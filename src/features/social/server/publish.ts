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
export type Slide = { url: string; kind: 'image' | 'video' };
export const MAX_SLIDES = 10;

/** Every photo/video of a post as signed links: the cover first, then the slides. */
export async function postSlides(
  session: OwnerSession,
  item: { id: string; mediaPath: string | null; mediaKind: 'image' | 'video' | null },
  seconds: number
): Promise<Slide[]> {
  if (!item.mediaPath || !item.mediaKind) return [];
  const extras = await session.repos
    .entities('kouture.post_media')
    .list({ eq: { itemId: item.id }, order: [{ field: 'createdAt' }] })
    .catch(() => []);
  const files = [
    { path: item.mediaPath, kind: item.mediaKind },
    ...extras.map((m) => ({ path: m.path, kind: m.kind }))
  ].slice(0, MAX_SLIDES);
  return Promise.all(
    files.map(async (f) => ({
      url: await session.repos.media.signedUrl(f.path, seconds),
      kind: f.kind
    }))
  );
}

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
  const slides = await postSlides(session, item, SIGNED_LINK_SECONDS);
  const postUrl = await publishToInstagram({ auth, userId, slides, caption: item.caption });
  await items.update(item.id, {
    status: 'published',
    publishedAt: now.toISOString(),
    postUrl
  });
  return { postUrl, demo: false };
}

/**
 * Container → wait → publish → permalink. One slide is a photo or a Reel; two
 * to ten become a carousel (each slide its own container, then the album).
 */
export async function publishToInstagram(input: {
  auth: GraphAuth;
  userId: string;
  slides: Slide[];
  caption: string;
}): Promise<string | null> {
  const { auth, userId, slides, caption } = input;
  if (slides.length === 0)
    throw new AppError('INVALID', 'Add a photo or video to this post first.');
  if (slides.length > MAX_SLIDES) throw new AppError('INVALID', 'A carousel holds up to 10.');
  let containerId: string;
  if (slides.length === 1) {
    const [slide] = slides;
    const container = await graph<{ id: string }>(
      `${userId}/media`,
      slide.kind === 'video'
        ? { media_type: 'REELS', video_url: slide.url, caption, share_to_feed: 'true' }
        : { image_url: slide.url, caption },
      auth,
      'POST'
    );
    containerId = container.id;
  } else {
    const children: string[] = [];
    for (const slide of slides) {
      const child = await graph<{ id: string }>(
        `${userId}/media`,
        slide.kind === 'video'
          ? { is_carousel_item: 'true', media_type: 'VIDEO', video_url: slide.url }
          : { is_carousel_item: 'true', image_url: slide.url },
        auth,
        'POST'
      );
      children.push(child.id);
    }
    for (const [i, id] of children.entries()) {
      if (slides[i].kind === 'video') await waitUntilReady(id, auth);
    }
    const album = await graph<{ id: string }>(
      `${userId}/media`,
      { media_type: 'CAROUSEL', children: children.join(','), caption },
      auth,
      'POST'
    );
    containerId = album.id;
  }
  await waitUntilReady(containerId, auth);
  const published = await graph<{ id: string }>(
    `${userId}/media_publish`,
    { creation_id: containerId },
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
