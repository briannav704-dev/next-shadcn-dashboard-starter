import 'server-only';

import { dayKey } from '@/lib/dates';
import { readEnv } from '@/server/env';
import { AppError, isAppError } from '@/server/errors';
import { open, seal } from '@/server/secret-box';
import type { RowOf } from '@/server/entities/definitions';
import type { OwnerSession } from '@/server/session';

import { type InstagramApp, exchangeInstagramCode, refreshInstagramToken } from './instagram-login';
import {
  type TikTokApp,
  type TikTokTokens,
  exchangeTikTokCode,
  pullTikTok,
  refreshTikTokToken
} from './tiktok';
import {
  type GraphAuth,
  type MetaApp,
  type PlatformPull,
  exchangeCode,
  graph,
  pullInstagramComments,
  pullFacebook,
  pullInstagram
} from './meta';

export const TOKEN_PURPOSE = 'meta-page-token';
export const INSTAGRAM_PURPOSE = 'instagram-token';
// Instagram Login tokens last 60 days; refresh once they're 10 days old.
export const REFRESH_WHEN_LEFT_MS = 50 * 86_400_000;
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

export function instagramApp(): InstagramApp | null {
  const env = readEnv();
  if (!env.INSTAGRAM_APP_ID || !env.INSTAGRAM_APP_SECRET) return null;
  return { appId: env.INSTAGRAM_APP_ID, appSecret: env.INSTAGRAM_APP_SECRET };
}

/**
 * Key for sealing Instagram Login tokens. Either app secret works; the Meta one
 * comes first so a token pasted from the Meta dashboard needs no extra setup.
 */
export function instagramSealSecret(): string | null {
  const env = readEnv();
  return env.META_APP_SECRET ?? env.INSTAGRAM_APP_SECRET ?? null;
}

/** True when a pasted Instagram token can be stored. */
export function canPasteInstagramToken(): boolean {
  return instagramSealSecret() !== null;
}

/**
 * Saves a token copied from the Meta dashboard ("Generate token"), after
 * checking it works. Two kinds come out of the dashboard:
 * - an Instagram Login token (starts "IG"), read on graph.instagram.com, 60 days;
 * - a Facebook system-user token (starts "EAA"), read on graph.facebook.com for
 *   the given Instagram account id, no expiry.
 */
export async function saveInstagramToken(
  session: OwnerSession,
  token: string,
  instagramAccountId: string | null
): Promise<SocialSyncResult> {
  const tokens = session.repos.entities('kouture.social_tokens');
  const existing = await tokens.list();
  const replace = async (platform: 'meta' | 'instagram') => {
    for (const t of existing.filter((t) => t.platform !== platform && t.platform !== 'tiktok')) {
      await tokens.remove(t.id);
    }
  };

  if (token.startsWith('EAA')) {
    const meta = metaApp();
    if (!meta)
      throw new AppError('INVALID', 'Add META_APP_ID and META_APP_SECRET in Vercel first.');
    if (!instagramAccountId) {
      throw new AppError(
        'INVALID',
        'Also paste your Instagram account ID: the number under your username on that page.'
      );
    }
    const account = await graph<{ id?: string; username?: string }>(
      instagramAccountId,
      { fields: 'username' },
      { token, appSecret: meta.appSecret }
    );
    if (!account.id) throw new AppError('INVALID', 'That token can’t open that Instagram account.');
    await tokens.upsert({
      platform: 'meta',
      tokenCiphertext: seal(token, meta.appSecret, TOKEN_PURPOSE),
      pageId: null,
      instagramId: instagramAccountId,
      expiresAt: null
    });
    await replace('meta');
    return syncSocialForOwner(session, { force: true });
  }

  const secret = instagramSealSecret();
  if (!secret) throw new AppError('INVALID', 'Add META_APP_SECRET in Vercel first.');
  const me = await graph<{ user_id?: string | number; id?: string; username?: string }>(
    'me',
    { fields: 'user_id,username' },
    { token, appSecret: secret, host: 'instagram' }
  );
  const userId = String(me.user_id ?? me.id ?? '');
  if (!userId) throw new AppError('INVALID', 'That token didn’t open an Instagram account.');
  await tokens.upsert({
    platform: 'instagram',
    tokenCiphertext: seal(token, secret, INSTAGRAM_PURPOSE),
    pageId: null,
    instagramId: userId,
    // Dashboard tokens last 60 days from when they were made; refresh early to be safe.
    expiresAt: new Date(Date.now() + 45 * 86_400_000).toISOString()
  });
  await replace('instagram');
  return syncSocialForOwner(session, { force: true });
}

/** Finishes the Instagram-only login: stores the encrypted 60-day token, then pulls stats. */
export async function connectInstagram(
  session: OwnerSession,
  code: string,
  redirectUri: string
): Promise<SocialSyncResult> {
  const app = instagramApp();
  const secret = instagramSealSecret();
  if (!app || !secret) throw new Error('Instagram app is not configured');
  const { token, userId, expiresAt } = await exchangeInstagramCode(app, code, redirectUri);
  await session.repos.entities('kouture.social_tokens').upsert({
    platform: 'instagram',
    tokenCiphertext: seal(token, secret, INSTAGRAM_PURPOSE),
    pageId: null,
    instagramId: userId,
    expiresAt
  });
  return syncSocialForOwner(session, { force: true });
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

export async function disconnectSocial(session: OwnerSession): Promise<void> {
  const { entities } = session.repos;
  const [tokens, accounts] = await Promise.all([
    entities('kouture.social_tokens').list(),
    entities('kouture.social_accounts').list()
  ]);
  for (const t of tokens.filter((t) => t.platform !== 'tiktok')) {
    await entities('kouture.social_tokens').remove(t.id);
  }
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
  const tokens = await entities('kouture.social_tokens').list();
  const meta = metaApp();
  const igSecret = instagramSealSecret();
  const metaToken = meta ? tokens.find((t) => t.platform === 'meta') : undefined;
  const igToken = igSecret ? tokens.find((t) => t.platform === 'instagram') : undefined;
  const tiktok = tiktokApp();
  const ttToken = tiktok ? tokens.find((t) => t.platform === 'tiktok') : undefined;
  if (!metaToken && !igToken && !ttToken) return { status: 'not_connected' };

  const accounts = await entities('kouture.social_accounts').list();
  const lastSync = accounts
    .map((a) => a.lastSyncedAt ?? '')
    .toSorted()
    .at(-1);
  if (!opts.force && lastSync && now.getTime() - Date.parse(lastSync) < MIN_GAP_MS) {
    return { status: 'skipped' };
  }

  const jobs: {
    platform: 'instagram' | 'facebook' | 'tiktok';
    externalId: string | null;
    pull: () => Promise<PlatformPull>;
  }[] = [];
  if (igToken && igSecret) {
    const userId = igToken.instagramId;
    jobs.push({
      platform: 'instagram',
      externalId: userId,
      pull: async () => {
        const auth = await instagramAuth(session, igToken, igSecret, now);
        const result = await pullInstagram('me', auth);
        return { ...result, account: { ...result.account, externalId: userId ?? 'me' } };
      }
    });
  }
  if (metaToken && meta) {
    const auth: GraphAuth = {
      token: open(metaToken.tokenCiphertext, meta.appSecret, TOKEN_PURPOSE),
      appSecret: meta.appSecret
    };
    const { instagramId, pageId } = metaToken;
    // An Instagram Login connection wins; the Page route is the fallback.
    if (instagramId && !igToken) {
      jobs.push({
        platform: 'instagram',
        externalId: instagramId,
        pull: () => pullInstagram(instagramId, auth)
      });
    }
    if (pageId) {
      jobs.push({
        platform: 'facebook',
        externalId: pageId,
        pull: () => pullFacebook(pageId, auth)
      });
    }
  }

  if (ttToken) {
    jobs.push({
      platform: 'tiktok',
      externalId: ttToken.accountId,
      pull: async () => pullTikTok(await tiktokAccess(session, now))
    });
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
        externalId: existing?.externalId ?? job.externalId ?? 'unknown',
        username: existing?.username ?? null,
        followers: existing?.followers ?? null,
        postsCount: existing?.postsCount ?? null,
        lastSyncedAt: now.toISOString(),
        syncOk: false,
        syncMessage: message.slice(0, 500)
      });
    }
  }
  // Comments come last and never fail the sync: older connections may lack the permission.
  await syncInstagramComments(session, now).catch((error: unknown) =>
    console.warn('[instagram comments]', error)
  );
  return { status: 'synced', posts, problems };
}

const COMMENT_WINDOW_DAYS = 14;
const COMMENT_POSTS = 10;

/** Copies new comments on her recent Instagram posts; marks ones she already answered. */
export async function syncInstagramComments(
  session: OwnerSession,
  now = new Date()
): Promise<number> {
  const { entities } = session.repos;
  const connection = await instagramConnection(session, now);
  if (!connection) return 0;
  const since = new Date(now.getTime() - COMMENT_WINDOW_DAYS * 86_400_000).toISOString();
  const [account] = await entities('kouture.social_accounts').list({
    eq: { platform: 'instagram' }
  });
  const recent = (
    await entities('kouture.social_posts').list({
      eq: { platform: 'instagram' },
      range: { field: 'postedAt', gte: since },
      order: [{ field: 'postedAt', ascending: false }],
      limit: COMMENT_POSTS
    })
  ).filter((p) => p.comments > 0);
  if (recent.length === 0) return 0;
  const pulled = await pullInstagramComments(
    recent.map((p) => p.externalId),
    account?.username ?? null,
    connection.auth
  );
  const comments = entities('kouture.social_comments');
  const known = new Map(
    (
      await comments.list({
        eq: { platform: 'instagram' },
        range: { field: 'commentedAt', gte: since }
      })
    ).map((c) => [c.externalId, c])
  );
  let added = 0;
  for (const c of pulled) {
    const existing = known.get(c.externalId);
    if (existing) {
      // Answered in the Instagram app: take it off her list.
      if (c.answered && (existing.status === 'new' || existing.status === 'drafted')) {
        await comments.update(existing.id, { status: 'replied' });
      }
      continue;
    }
    await comments.insert({
      platform: 'instagram',
      externalId: c.externalId,
      postExternalId: c.postExternalId,
      username: c.username,
      body: c.body,
      commentedAt: c.commentedAt,
      status: c.answered ? 'replied' : 'new'
    });
    added++;
  }
  return added;
}

/** Decrypts the Instagram token, refreshing it (and saving the new one) when it's getting old. */
async function instagramAuth(
  session: OwnerSession,
  token: RowOf<'kouture.social_tokens'>,
  secret: string,
  now: Date
): Promise<GraphAuth> {
  let plain = open(token.tokenCiphertext, secret, INSTAGRAM_PURPOSE);
  const left = token.expiresAt ? Date.parse(token.expiresAt) - now.getTime() : 0;
  if (left < REFRESH_WHEN_LEFT_MS) {
    try {
      const fresh = await refreshInstagramToken(plain, secret);
      plain = fresh.token;
      await session.repos.entities('kouture.social_tokens').upsert({
        platform: 'instagram',
        tokenCiphertext: seal(fresh.token, secret, INSTAGRAM_PURPOSE),
        pageId: null,
        instagramId: token.instagramId,
        expiresAt: fresh.expiresAt
      });
    } catch (error) {
      // A token under a day old can't be refreshed yet; the current one still works.
      if (left <= 0) throw error;
      console.warn('[instagram refresh]', error);
    }
  }
  return { token: plain, appSecret: secret, host: 'instagram' };
}

/** The saved Instagram connection, ready to call: Instagram Login first, else the Facebook route. */
export async function instagramConnection(
  session: OwnerSession,
  now = new Date()
): Promise<{ auth: GraphAuth; userId: string } | null> {
  const tokens = await session.repos.entities('kouture.social_tokens').list();
  const igSecret = instagramSealSecret();
  const igToken = tokens.find((t) => t.platform === 'instagram');
  if (igToken?.instagramId && igSecret) {
    return {
      auth: await instagramAuth(session, igToken, igSecret, now),
      userId: igToken.instagramId
    };
  }
  const meta = metaApp();
  const metaToken = tokens.find((t) => t.platform === 'meta');
  if (metaToken?.instagramId && meta) {
    return {
      auth: {
        token: open(metaToken.tokenCiphertext, meta.appSecret, TOKEN_PURPOSE),
        appSecret: meta.appSecret
      },
      userId: metaToken.instagramId
    };
  }
  return null;
}

// ── TikTok ────────────────────────────────────────────────────────────────
const TIKTOK_PURPOSE = 'tiktok-tokens';
// Access tokens last a day; refresh a little before they run out.
const TIKTOK_REFRESH_MARGIN_MS = 10 * 60_000;

export function tiktokApp(): TikTokApp | null {
  const env = readEnv();
  if (!env.TIKTOK_CLIENT_KEY || !env.TIKTOK_CLIENT_SECRET) return null;
  return { clientKey: env.TIKTOK_CLIENT_KEY, clientSecret: env.TIKTOK_CLIENT_SECRET };
}

async function saveTikTokTokens(session: OwnerSession, app: TikTokApp, tokens: TikTokTokens) {
  await session.repos.entities('kouture.social_tokens').upsert({
    platform: 'tiktok',
    tokenCiphertext: seal(JSON.stringify(tokens), app.clientSecret, TIKTOK_PURPOSE),
    pageId: null,
    instagramId: null,
    accountId: tokens.openId,
    expiresAt: tokens.accessExpiresAt
  });
}

export async function connectTikTok(
  session: OwnerSession,
  code: string,
  redirectUri: string
): Promise<SocialSyncResult> {
  const app = tiktokApp();
  if (!app) throw new Error('TikTok app is not configured');
  await saveTikTokTokens(session, app, await exchangeTikTokCode(app, code, redirectUri));
  return syncSocialForOwner(session, { force: true });
}

export async function disconnectTikTok(session: OwnerSession): Promise<void> {
  const { entities } = session.repos;
  for (const t of await entities('kouture.social_tokens').list({ eq: { platform: 'tiktok' } })) {
    await entities('kouture.social_tokens').remove(t.id);
  }
  for (const a of await entities('kouture.social_accounts').list({ eq: { platform: 'tiktok' } })) {
    await entities('kouture.social_accounts').remove(a.id);
  }
}

/** A working TikTok access token, refreshed (and re-saved) when it's about to expire. */
export async function tiktokAccess(session: OwnerSession, now = new Date()): Promise<string> {
  const app = tiktokApp();
  const [row] = await session.repos
    .entities('kouture.social_tokens')
    .list({ eq: { platform: 'tiktok' } });
  if (!app || !row) throw new AppError('INVALID', 'Connect TikTok on the Social planner first.');
  const tokens = JSON.parse(
    open(row.tokenCiphertext, app.clientSecret, TIKTOK_PURPOSE)
  ) as TikTokTokens;
  if (Date.parse(tokens.accessExpiresAt) - now.getTime() > TIKTOK_REFRESH_MARGIN_MS) {
    return tokens.access;
  }
  const fresh = await refreshTikTokToken(app, tokens.refresh, now);
  await saveTikTokTokens(session, app, fresh);
  return fresh.access;
}
