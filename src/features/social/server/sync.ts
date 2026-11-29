import 'server-only';

import { dayKey } from '@/lib/dates';
import { readEnv } from '@/server/env';
import { isAppError } from '@/server/errors';
import { open, seal } from '@/server/secret-box';
import type { OwnerSession } from '@/server/session';

import { type MetaApp, type PlatformPull, exchangeCode, pullFacebook, pullInstagram } from './meta';

const TOKEN_PURPOSE = 'meta-page-token';
const MIN_GAP_MS = 3 * 3_600_000;

export function metaApp(): MetaApp | null {
  const env = readEnv();
  if (!env.META_APP_ID || !env.META_APP_SECRET) return null;
  return {
    appId: env.META_APP_ID,
    appSecret: env.META_APP_SECRET,
    configId: env.META_LOGIN_CONFIG_ID
  };
}

/** Finishes the Facebook login: stores the encrypted page token, then pulls the first stats. */
export async function connectMeta(
  session: OwnerSession,
  code: string,
  redirectUri: string
): Promise<SocialSyncResult> {
  const app = metaApp();
  if (!app) throw new Error('Meta app is not configured');
  const { pageId, pageToken, instagramId } = await exchangeCode(app, code, redirectUri);
  await session.repos.entities('kouture.social_tokens').upsert({
    platform: 'meta',
    tokenCiphertext: seal(pageToken, app.appSecret, TOKEN_PURPOSE),
    pageId,
    instagramId
  });
  return syncSocialForOwner(session, { force: true });
}

export async function disconnectMeta(session: OwnerSession): Promise<void> {
  const { entities } = session.repos;
  const [tokens, accounts] = await Promise.all([
    entities('kouture.social_tokens').list({ eq: { platform: 'meta' } }),
    entities('kouture.social_accounts').list()
  ]);
  for (const t of tokens) await entities('kouture.social_tokens').remove(t.id);
  for (const a of accounts.filter((a) => a.platform !== 'tiktok')) {
    await entities('kouture.social_accounts').remove(a.id);
  }
}

export type SocialSyncResult =
  | { status: 'not_connected' }
  | { status: 'skipped' }
  | { status: 'synced'; posts: number; problems: string[] };

/**
 * Pulls Instagram and Facebook numbers into the app. Safe to call often: it
 * skips if the last pull was recent unless `force` is set, and a failure on one
 * platform is recorded on that account without stopping the other.
 */
export async function syncSocialForOwner(
  session: OwnerSession,
  opts: { force: boolean; now?: Date }
): Promise<SocialSyncResult> {
  const now = opts.now ?? new Date();
  const { entities } = session.repos;
  // The preview keeps its sample numbers; there's nothing to pull.
  if (session.mode === 'demo') return { status: 'skipped' };
  const app = metaApp();
  const [token] = await entities('kouture.social_tokens').list({ eq: { platform: 'meta' } });
  if (!app || !token) return { status: 'not_connected' };

  const accounts = await entities('kouture.social_accounts').list();
  const lastSync = accounts
    .map((a) => a.lastSyncedAt ?? '')
    .toSorted()
    .at(-1);
  if (!opts.force && lastSync && now.getTime() - Date.parse(lastSync) < MIN_GAP_MS) {
    return { status: 'skipped' };
  }

  const auth = {
    token: open(token.tokenCiphertext, app.appSecret, TOKEN_PURPOSE),
    appSecret: app.appSecret
  };
  const jobs: { platform: 'instagram' | 'facebook'; pull: () => Promise<PlatformPull> }[] = [];
  if (token.instagramId) {
    const id = token.instagramId;
    jobs.push({ platform: 'instagram', pull: () => pullInstagram(id, auth) });
  }
  if (token.pageId) {
    const id = token.pageId;
    jobs.push({ platform: 'facebook', pull: () => pullFacebook(id, auth) });
  }

  let posts = 0;
  const problems: string[] = [];
  const today = dayKey(now, session.profile.timezone);
  for (const job of jobs) {
    const existing = accounts.find((a) => a.platform === job.platform);
    try {
      const result = await job.pull();
      await entities('kouture.social_accounts').upsert({
        platform: job.platform,
        ...result.account,
        lastSyncedAt: now.toISOString(),
        syncOk: true,
        syncMessage: null
      });
      if (result.account.followers !== null) {
        await entities('kouture.social_followers').upsert({
          platform: job.platform,
          day: today,
          followers: result.account.followers
        });
      }
      for (const post of result.posts) {
        await entities('kouture.social_posts').upsert(post);
        posts++;
      }
    } catch (error) {
      const message =
        isAppError(error) && error.code !== 'UPSTREAM'
          ? error.message
          : 'Couldn’t read the latest numbers. Trying again later.';
      if (!isAppError(error) || error.code === 'UPSTREAM') console.error('[social sync]', error);
      problems.push(message);
      await entities('kouture.social_accounts').upsert({
        platform: job.platform,
        externalId:
          existing?.externalId ??
          (job.platform === 'instagram' ? token.instagramId : token.pageId) ??
          'unknown',
        username: existing?.username ?? null,
        followers: existing?.followers ?? null,
        postsCount: existing?.postsCount ?? null,
        lastSyncedAt: now.toISOString(),
        syncOk: false,
        syncMessage: message.slice(0, 500)
      });
    }
  }
  return { status: 'synced', posts, problems };
}
