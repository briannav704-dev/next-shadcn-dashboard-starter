'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { type ActionResult, runAction } from '@/server/action-result';
import { AppError } from '@/server/errors';
import { requireOwnerAction } from '@/server/session';

import { disconnectTikTok, tiktokAccess } from './sync';
import { type CreatorInfo, publishTikTokVideo, tiktokCreatorInfo } from './tiktok';

const itemId = z.string().min(1).max(64);

function refresh() {
  revalidatePath('/kouture/social');
}

const SAMPLE_CREATOR: CreatorInfo = {
  nickname: 'Kouture Nail Bar',
  username: 'kouturenailbar',
  privacyOptions: ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'],
  commentDisabled: false,
  duetDisabled: false,
  stitchDisabled: false,
  maxDurationSec: 600
};

/** TikTok asks apps to show who is posting and the choices allowed, right before posting. */
export async function tiktokCreatorAction(): Promise<ActionResult<CreatorInfo>> {
  return runAction(z.undefined(), undefined, async () => {
    const session = await requireOwnerAction();
    if (session.mode === 'demo') return SAMPLE_CREATOR;
    return tiktokCreatorInfo(await tiktokAccess(session));
  });
}

const postSchema = z.object({
  itemId,
  privacyLevel: z.string().regex(/^[A-Z_]{3,40}$/, 'Choose who can see this video.'),
  allowComments: z.boolean(),
  allowDuet: z.boolean(),
  allowStitch: z.boolean(),
  ownBrand: z.boolean()
});

/** The owner's own tap, after choosing who can see it: uploads the video to TikTok. */
export async function postToTikTokAction(
  input: z.infer<typeof postSchema>
): Promise<ActionResult<{ demo: boolean }>> {
  return runAction(postSchema, input, async ({ itemId: id, ...options }) => {
    const session = await requireOwnerAction();
    const items = session.repos.entities('kouture.marketing_items');
    const item = await items.get(id);
    if (item.channel !== 'tiktok') throw new AppError('INVALID', 'This post isn’t a TikTok.');
    if (item.publishedAt) throw new AppError('CONFLICT', 'This video is already on TikTok.');
    if (!item.mediaPath || item.mediaKind !== 'video') {
      throw new AppError('INVALID', 'Add a video to this post first.');
    }
    if (session.mode !== 'demo') {
      const token = await tiktokAccess(session);
      const creator = await tiktokCreatorInfo(token);
      if (!creator.privacyOptions.includes(options.privacyLevel)) {
        throw new AppError('INVALID', 'Choose who can see this video again.');
      }
      const url = await session.repos.media.signedUrl(item.mediaPath, 600);
      const file = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!file.ok) throw new AppError('UPSTREAM', 'Couldn’t read the video from storage');
      await publishTikTokVideo(
        token,
        {
          bytes: await file.arrayBuffer(),
          contentType: item.mediaPath.endsWith('.mov') ? 'video/quicktime' : 'video/mp4'
        },
        {
          caption: item.caption ?? '',
          privacyLevel: options.privacyLevel,
          allowComments: options.allowComments && !creator.commentDisabled,
          allowDuet: options.allowDuet && !creator.duetDisabled,
          allowStitch: options.allowStitch && !creator.stitchDisabled,
          ownBrand: options.ownBrand
        }
      );
    }
    await items.update(id, { status: 'published', publishedAt: new Date().toISOString() });
    refresh();
    return { demo: session.mode === 'demo' };
  });
}

export async function disconnectTikTokAction(): Promise<ActionResult> {
  return runAction(z.undefined(), undefined, async () => {
    const session = await requireOwnerAction();
    await disconnectTikTok(session);
    refresh();
    return undefined;
  });
}
