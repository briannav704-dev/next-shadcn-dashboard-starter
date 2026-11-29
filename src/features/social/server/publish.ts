import 'server-only';

import { AppError } from '@/server/errors';
import type { OwnerSession } from '@/server/session';

import { type GraphAuth, graph } from './meta';
import { instagramConnection } from './sync';

// Instagram Content Publishing: create a media container from a file Instagram
// fetches through a short-lived signed link, wait for it, then publish. Called
// only from the owner's own "Post now" or an approval she has already granted.

const SIGNED_LINK_SECONDS = 3600;
const VIDEO_WAIT_MS = 45_000;
const POLL_MS = 3000;

export type PublishResult = { postUrl: string | null; demo: boolean };

export async function publishMarketingItem(
  session: OwnerSession,
  itemId: string,
  now = new Date()
): Promise<PublishResult> {
  const items = session.repos.entities('kouture.marketing_items');
  const item = await items.get(itemId);
  if (item.channel !== 'instagram') {
    throw new AppError('INVALID', 'Only Instagram posts can be posted from the app for now.');
  }
  if (item.publishedAt) throw new AppError('CONFLICT', 'This post is already live on Instagram.');
  if (!item.mediaPath || !item.mediaKind) {
    throw new AppError('INVALID', 'Add a photo or video to this post first.');
  }
  if (!item.caption?.trim()) throw new AppError('INVALID', 'Add a caption first.');

  if (session.mode === 'demo') {
    await items.update(item.id, { status: 'published', publishedAt: now.toISOString() });
    return { postUrl: null, demo: true };
  }

  const connection = await instagramConnection(session, now);
  if (!connection) {
    throw new AppError('INVALID', 'Connect Instagram on the Social planner first.');
  }
  const { auth, userId } = connection;
  const fileUrl = await session.repos.media.signedUrl(item.mediaPath, SIGNED_LINK_SECONDS);
  const postUrl = await publishToInstagram({
    auth,
    userId,
    mediaUrl: fileUrl,
    mediaKind: item.mediaKind,
    caption: item.caption
  });
  await items.update(item.id, {
    status: 'published',
    publishedAt: now.toISOString(),
    postUrl
  });
  return { postUrl, demo: false };
}

/** Container → wait → publish → permalink. Shared by "Post now" and scheduled posts. */
export async function publishToInstagram(input: {
  auth: GraphAuth;
  userId: string;
  mediaUrl: string;
  mediaKind: 'image' | 'video';
  caption: string;
}): Promise<string | null> {
  const { auth, userId, mediaUrl, mediaKind, caption } = input;
  const container = await graph<{ id: string }>(
    `${userId}/media`,
    mediaKind === 'video'
      ? { media_type: 'REELS', video_url: mediaUrl, caption, share_to_feed: 'true' }
      : { image_url: mediaUrl, caption },
    auth,
    'POST'
  );
  await waitUntilReady(container.id, auth);
  const published = await graph<{ id: string }>(
    `${userId}/media_publish`,
    { creation_id: container.id },
    auth,
    'POST'
  );
  const details = await graph<{ permalink?: string }>(
    published.id,
    { fields: 'permalink' },
    auth
  ).catch(() => ({ permalink: undefined }));
  return details.permalink?.startsWith('https://') ? details.permalink : null;
}

/** Instagram processes uploads before they can be published; videos take a while. */
async function waitUntilReady(containerId: string, auth: GraphAuth): Promise<void> {
  const deadline = Date.now() + VIDEO_WAIT_MS;
  for (;;) {
    const { status_code } = await graph<{ status_code?: string }>(
      containerId,
      { fields: 'status_code' },
      auth
    );
    if (!status_code || status_code === 'FINISHED' || status_code === 'PUBLISHED') return;
    if (status_code === 'ERROR' || status_code === 'EXPIRED') {
      throw new AppError(
        'INVALID',
        'Instagram couldn’t use that file. Photos must be JPEG; videos MP4 or MOV, 3–90 seconds.'
      );
    }
    if (Date.now() > deadline) {
      throw new AppError(
        'INVALID',
        'Instagram is still processing the video. Wait a minute, then tap Post again.'
      );
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}
