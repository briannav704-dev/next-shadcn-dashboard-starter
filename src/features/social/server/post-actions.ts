'use server';

import { randomUUID } from 'node:crypto';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { z } from 'zod';

import { assertUnderDailyCap, planWeek, writeCaption } from '@/features/team/server/brain';
import { type ActionResult, runAction } from '@/server/action-result';
import { aiEnabled } from '@/server/ai';
import { MEDIA_PATH } from '@/server/entities/definitions';
import { AppError } from '@/server/errors';
import { type OwnerSession, requireOwnerAction } from '@/server/session';

import { MAX_SLIDES, type PublishResult, publishMarketingItem } from './publish';
import { type ScheduleResult, cancelSchedule, schedulePost } from './scheduler';

function refresh() {
  revalidatePath('/kouture/social');
  revalidatePath('/kouture/marketing');
  revalidatePath('/approvals');
}

// The preview's owner id isn't a uuid; give its sample files a stable folder.
function ownerFolder(session: OwnerSession): string {
  return session.mode === 'demo' ? '00000000-0000-0000-0000-000000000000' : session.profile.id;
}

const itemId = z.string().min(1).max(64);
const EXT = { image: ['jpg'], video: ['mp4', 'mov'] } as const;

const prepareSchema = z.object({
  itemId,
  kind: z.enum(['image', 'video']),
  ext: z.enum(['jpg', 'mp4', 'mov'])
});

/** Step 1 of an upload: a one-time link the browser sends the file to directly. */
export async function prepareMediaUploadAction(
  input: z.infer<typeof prepareSchema>
): Promise<ActionResult<{ path: string; uploadUrl: string | null }>> {
  return runAction(prepareSchema, input, async ({ itemId, kind, ext }) => {
    if (!(EXT[kind] as readonly string[]).includes(ext)) {
      throw new AppError('INVALID', 'Photos must be JPEG; videos MP4 or MOV.');
    }
    const session = await requireOwnerAction();
    await session.repos.entities('kouture.marketing_items').get(itemId);
    const path = `${ownerFolder(session)}/${randomUUID()}.${ext}`;
    const upload = await session.repos.media.createUpload(path);
    return { path, uploadUrl: upload?.url ?? null };
  });
}

const attachSchema = z.object({
  itemId,
  path: z.string().regex(MEDIA_PATH),
  kind: z.enum(['image', 'video'])
});

/** Step 2: link the uploaded file to the post, replacing any earlier one. */
export async function attachMediaAction(
  input: z.infer<typeof attachSchema>
): Promise<ActionResult> {
  return runAction(attachSchema, input, async ({ itemId, path, kind }) => {
    const session = await requireOwnerAction();
    if (!path.startsWith(`${ownerFolder(session)}/`)) {
      throw new AppError('FORBIDDEN', 'That file isn’t yours.');
    }
    const items = session.repos.entities('kouture.marketing_items');
    const item = await items.get(itemId);
    if (!item.mediaPath) {
      await items.update(itemId, { mediaPath: path, mediaKind: kind });
    } else {
      // Already has a cover: this one becomes the next carousel slide.
      const slides = session.repos.entities('kouture.post_media');
      const existing = await slides.list({ eq: { itemId } });
      if (existing.length + 1 >= MAX_SLIDES) {
        await session.repos.media.remove(path).catch(() => undefined);
        throw new AppError('INVALID', 'A carousel holds up to 10 photos and videos.');
      }
      await slides.insert({ itemId, path, kind });
    }
    // A scheduled post holds links to the old files; she reschedules with the new set.
    await cancelSchedule(session, itemId);
    refresh();
    return undefined;
  });
}

/** Removes every photo and video from the post. */
export async function removeMediaAction(input: { itemId: string }): Promise<ActionResult> {
  return runAction(z.object({ itemId }), input, async ({ itemId }) => {
    const session = await requireOwnerAction();
    const items = session.repos.entities('kouture.marketing_items');
    const slides = session.repos.entities('kouture.post_media');
    const item = await items.get(itemId);
    const extras = await slides.list({ eq: { itemId } }).catch(() => []);
    if (!item.mediaPath && extras.length === 0) return undefined;
    await items.update(itemId, { mediaPath: null, mediaKind: null });
    for (const extra of extras) await slides.remove(extra.id);
    await cancelSchedule(session, itemId);
    for (const path of [item.mediaPath, ...extras.map((e) => e.path)]) {
      if (path) await session.repos.media.remove(path).catch(() => undefined);
    }
    refresh();
    return undefined;
  });
}

/** The owner's own tap: posts right away, no approval needed. */
export async function postNowAction(input: {
  itemId: string;
}): Promise<ActionResult<PublishResult>> {
  return runAction(z.object({ itemId }), input, async ({ itemId }) => {
    const session = await requireOwnerAction();
    const result = await publishMarketingItem(session, itemId);
    await cancelSchedule(session, itemId);
    refresh();
    return result;
  });
}

/** Linda drafts the caption in the brand voice and saves it on the post. */
export async function writeCaptionAction(input: {
  itemId: string;
}): Promise<ActionResult<{ caption: string }>> {
  return runAction(z.object({ itemId }), input, async ({ itemId }) => {
    if (!aiEnabled()) {
      throw new AppError('INVALID', 'Linda needs the AI brain to write captions.');
    }
    const session = await requireOwnerAction();
    await assertUnderDailyCap(session, new Date());
    const items = session.repos.entities('kouture.marketing_items');
    const item = await items.get(itemId);
    const caption = await writeCaption(session, item);
    await items.update(itemId, { caption });
    refresh();
    return { caption };
  });
}

const scheduleSchema = z.object({
  itemId,
  publishAt: z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'Pick a date and time.')
});

/** Posts automatically at the chosen time, even with the app closed. */
export async function schedulePostAction(
  input: z.infer<typeof scheduleSchema>
): Promise<ActionResult<ScheduleResult>> {
  return runAction(scheduleSchema, input, async ({ itemId, publishAt }) => {
    const session = await requireOwnerAction();
    const h = await headers();
    const host = h.get('x-forwarded-host') ?? h.get('host') ?? '';
    const origin = `${h.get('x-forwarded-proto') ?? 'https'}://${host}`;
    const result = await schedulePost(session, itemId, new Date(publishAt), origin);
    refresh();
    return result;
  });
}

export async function cancelScheduleAction(input: { itemId: string }): Promise<ActionResult> {
  return runAction(z.object({ itemId }), input, async ({ itemId }) => {
    const session = await requireOwnerAction();
    await cancelSchedule(session, itemId);
    refresh();
    return undefined;
  });
}

const FORMAT_KIND = { photo: 'post', carousel: 'post', reel: 'reel' } as const;

/** Linda drafts the coming week of Instagram into the planner, ready for photos. */
export async function planWeekAction(): Promise<ActionResult<{ planned: number }>> {
  return runAction(z.undefined(), undefined, async () => {
    if (!aiEnabled()) throw new AppError('INVALID', 'Linda needs the AI brain to plan your week.');
    const session = await requireOwnerAction();
    await assertUnderDailyCap(session, new Date());
    const plan = await planWeek(session);
    const items = session.repos.entities('kouture.marketing_items');
    for (const post of plan) {
      await items.insert({
        title: post.title,
        channel: 'instagram',
        kind: FORMAT_KIND[post.format],
        scheduledOn: post.day,
        status: 'drafting',
        caption: post.caption,
        notes: [
          `Post at ${post.time}`,
          post.format === 'carousel' ? 'Format: carousel (add several photos)' : null,
          post.shoot ? `Shoot: ${post.shoot}` : null,
          'Planned by Linda'
        ]
          .filter(Boolean)
          .join('\n')
      });
    }
    refresh();
    return { planned: plan.length };
  });
}
