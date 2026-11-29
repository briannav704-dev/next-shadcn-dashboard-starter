'use server';

import { randomUUID } from 'node:crypto';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { z } from 'zod';

import { assertUnderDailyCap, writeCaption } from '@/features/team/server/brain';
import { type ActionResult, runAction } from '@/server/action-result';
import { aiEnabled } from '@/server/ai';
import { MEDIA_PATH } from '@/server/entities/definitions';
import { AppError } from '@/server/errors';
import { type OwnerSession, requireOwnerAction } from '@/server/session';

import { type PublishResult, publishMarketingItem } from './publish';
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
    await items.update(itemId, { mediaPath: path, mediaKind: kind });
    // A scheduled post holds a link to the old file; she reschedules with the new one.
    await cancelSchedule(session, itemId);
    if (item.mediaPath && item.mediaPath !== path) {
      await session.repos.media.remove(item.mediaPath).catch(() => undefined);
    }
    refresh();
    return undefined;
  });
}

export async function removeMediaAction(input: { itemId: string }): Promise<ActionResult> {
  return runAction(z.object({ itemId }), input, async ({ itemId }) => {
    const session = await requireOwnerAction();
    const items = session.repos.entities('kouture.marketing_items');
    const item = await items.get(itemId);
    if (!item.mediaPath) return undefined;
    await items.update(itemId, { mediaPath: null, mediaKind: null });
    await cancelSchedule(session, itemId);
    await session.repos.media.remove(item.mediaPath).catch(() => undefined);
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
