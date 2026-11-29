import 'server-only';

import { createHash, createHmac } from 'node:crypto';

import { createSchedulerRepository } from '@/server/data/scheduler-repository';
import { readEnv } from '@/server/env';
import { AppError, isAppError, publicMessage } from '@/server/errors';
import { open, seal } from '@/server/secret-box';
import type { OwnerSession } from '@/server/session';

import { refreshInstagramToken } from './instagram-login';
import type { GraphAuth } from './meta';
import { publishToInstagram } from './publish';
import {
  INSTAGRAM_PURPOSE,
  REFRESH_WHEN_LEFT_MS,
  TOKEN_PURPOSE,
  instagramConnection,
  instagramSealSecret
} from './sync';

// Scheduled Instagram posts. The owner's side saves the post with a signed
// media link valid past its time; the timer's side (no session) publishes it.

const MIN_LEAD_MS = 5 * 60_000;
const MAX_LEAD_MS = 28 * 86_400_000;
// The signed media link must outlive the post time, with room for retries.
const LINK_GRACE_MS = 3 * 86_400_000;

/** Derived from the app secret, so there's nothing extra to set up or leak. */
export function schedulerSecret(): string | null {
  const secret = instagramSealSecret();
  return secret ? createHmac('sha256', secret).update('kouture-scheduler-v1').digest('hex') : null;
}

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

export type ScheduleResult = { publishAt: string; timerRunning: boolean };

export async function schedulePost(
  session: OwnerSession,
  itemId: string,
  publishAt: Date,
  origin: string,
  now = new Date()
): Promise<ScheduleResult> {
  const lead = publishAt.getTime() - now.getTime();
  if (lead < MIN_LEAD_MS) throw new AppError('INVALID', 'Pick a time at least 5 minutes from now.');
  if (lead > MAX_LEAD_MS) throw new AppError('INVALID', 'Pick a time within the next 4 weeks.');
  const items = session.repos.entities('kouture.marketing_items');
  const item = await items.get(itemId);
  if (item.channel !== 'instagram') {
    throw new AppError('INVALID', 'Only Instagram posts can be scheduled for now.');
  }
  if (item.publishedAt) throw new AppError('CONFLICT', 'This post is already live on Instagram.');
  if (!item.mediaPath || !item.mediaKind) {
    throw new AppError('INVALID', 'Add a photo or video to this post first.');
  }
  if (!item.caption?.trim()) throw new AppError('INVALID', 'Add a caption first.');
  if (session.mode !== 'demo' && !(await instagramConnection(session, now))) {
    throw new AppError('INVALID', 'Connect Instagram on the Social planner first.');
  }
  const secret = schedulerSecret();
  if (!secret && session.mode !== 'demo') {
    throw new AppError('INVALID', 'Add META_APP_SECRET in Vercel first.');
  }

  const mediaUrl = await session.repos.media.signedUrl(
    item.mediaPath,
    Math.ceil((lead + LINK_GRACE_MS) / 1000)
  );
  await session.repos.entities('kouture.scheduled_posts').upsert({
    itemId,
    publishAt: publishAt.toISOString(),
    mediaUrl,
    mediaKind: item.mediaKind,
    status: 'pending',
    attempts: 0,
    lastError: null
  });
  await items.update(itemId, {
    status: 'scheduled',
    scheduledOn: publishAt.toISOString().slice(0, 10)
  });
  // The preview has no timer; nothing would publish there anyway.
  const timerRunning = secret
    ? await session.repos.scheduler.enable(`${origin}/api/cron/publish`, sha256(secret))
    : true;
  return { publishAt: publishAt.toISOString(), timerRunning };
}

/** Stops a scheduled post (before it goes out); the post goes back to Ready. */
export async function cancelSchedule(session: OwnerSession, itemId: string): Promise<void> {
  const schedules = session.repos.entities('kouture.scheduled_posts');
  // Before the scheduling update is applied there's nothing to cancel.
  const [scheduled] = await schedules.list({ eq: { itemId } }).catch(() => []);
  if (!scheduled || scheduled.status === 'done') return;
  await schedules.update(scheduled.id, { status: 'cancelled' });
  const item = await session.repos.entities('kouture.marketing_items').get(itemId);
  if (!item.publishedAt && item.status === 'scheduled') {
    await session.repos.entities('kouture.marketing_items').update(itemId, { status: 'ready' });
  }
}

export type DueRunResult = { posted: number; failed: number };

/** The timer's run: publish whatever is due. Safe to call any time, by anyone. */
export async function publishDuePosts(now = new Date()): Promise<DueRunResult> {
  const secret = schedulerSecret();
  const sealSecret = instagramSealSecret();
  if (!secret || !sealSecret) return { posted: 0, failed: 0 };
  const repo = createSchedulerRepository(secret);
  const due = await repo.claimDue();
  let posted = 0;
  let failed = 0;
  for (const post of due) {
    try {
      if (!post.caption?.trim()) throw new AppError('INVALID', 'The post has no caption.');
      const auth = await authFor(post, sealSecret, repo, now);
      const postUrl = await publishToInstagram({
        auth,
        userId: post.instagramId!,
        mediaUrl: post.mediaUrl,
        mediaKind: post.mediaKind,
        caption: post.caption
      });
      await repo.finish(post.id, { ok: true, postUrl });
      posted++;
    } catch (error) {
      if (!isAppError(error) || error.code === 'UPSTREAM') console.error('[scheduled post]', error);
      await repo
        .finish(post.id, { ok: false, error: publicMessage(error) })
        .catch((e: unknown) => console.error('[scheduled post finish]', e));
      failed++;
    }
  }
  return { posted, failed };
}

async function authFor(
  post: Awaited<ReturnType<ReturnType<typeof createSchedulerRepository>['claimDue']>>[number],
  sealSecret: string,
  repo: ReturnType<typeof createSchedulerRepository>,
  now: Date
): Promise<GraphAuth> {
  if (!post.tokenCiphertext || !post.instagramId) {
    throw new AppError('INVALID', 'Instagram isn’t connected anymore. Reconnect it.');
  }
  if (post.tokenPlatform === 'meta') {
    const metaSecret = readEnv().META_APP_SECRET;
    if (!metaSecret) throw new AppError('INVALID', 'META_APP_SECRET is missing in Vercel.');
    return { token: open(post.tokenCiphertext, metaSecret, TOKEN_PURPOSE), appSecret: metaSecret };
  }
  let token = open(post.tokenCiphertext, sealSecret, INSTAGRAM_PURPOSE);
  const left = post.tokenExpiresAt ? Date.parse(post.tokenExpiresAt) - now.getTime() : 0;
  if (left < REFRESH_WHEN_LEFT_MS) {
    try {
      const fresh = await refreshInstagramToken(token, sealSecret);
      token = fresh.token;
      await repo.saveToken(seal(fresh.token, sealSecret, INSTAGRAM_PURPOSE), fresh.expiresAt);
    } catch (error) {
      if (left <= 0) throw error;
      console.warn('[instagram refresh]', error);
    }
  }
  return { token, appSecret: sealSecret, host: 'instagram' };
}
