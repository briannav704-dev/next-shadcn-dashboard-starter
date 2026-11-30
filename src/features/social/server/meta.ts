import 'server-only';

import { createHmac } from 'node:crypto';

import { AppError } from '@/server/errors';

import type { SocialPostInput } from '../lib/stats';

// Meta Graph API: read-only Instagram and Facebook Page stats for the owner's
// own accounts. The page token from a long-lived user token doesn't expire, so
// one connection keeps working until she disconnects or changes her password.

export const META_STATE_COOKIE = 'kouture_meta_state';

const VERSION = 'v24.0';
const HOSTS = {
  facebook: `https://graph.facebook.com/${VERSION}`,
  // Instagram Login (no Facebook Page): same objects, its own host.
  instagram: `https://graph.instagram.com/${VERSION}`
};

/** How to call the Graph API: a token, and which login it came from. */
export type GraphAuth = { token: string; appSecret: string; host?: keyof typeof HOSTS };
export const META_SCOPES = [
  'pages_show_list',
  'pages_read_engagement',
  'read_insights',
  'instagram_basic',
  'instagram_manage_insights',
  'business_management'
];

export type MetaApp = { appId: string; appSecret: string; configId?: string };

export function authorizeUrl(app: MetaApp, redirectUri: string, state: string): string {
  const url = new URL(`https://www.facebook.com/${VERSION}/dialog/oauth`);
  url.searchParams.set('client_id', app.appId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('state', state);
  url.searchParams.set('response_type', 'code');
  // Facebook Login for Business apps pick permissions with a saved configuration.
  if (app.configId) url.searchParams.set('config_id', app.configId);
  else url.searchParams.set('scope', META_SCOPES.join(','));
  return url.toString();
}

type GraphError = {
  error?: { message?: string; code?: number; error_subcode?: number; error_user_msg?: string };
};

export async function graph<T>(
  path: string,
  params: Record<string, string>,
  auth: GraphAuth | null,
  method: 'GET' | 'POST' = 'GET'
): Promise<T> {
  const host = auth?.host ?? 'facebook';
  // A leading slash skips the version: Instagram's token endpoints are unversioned.
  const url = new URL(
    path.startsWith('/') ? `${new URL(HOSTS[host]).origin}${path}` : `${HOSTS[host]}/${path}`
  );
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  if (auth) {
    url.searchParams.set('access_token', auth.token);
    if (host === 'facebook') {
      url.searchParams.set(
        'appsecret_proof',
        createHmac('sha256', auth.appSecret).update(auth.token).digest('hex')
      );
    }
  }
  let response: Response;
  try {
    response =
      method === 'POST'
        ? // Captions can be long, so POST parameters go in the body, not the URL.
          await fetch(`${url.origin}${url.pathname}`, {
            method: 'POST',
            body: url.searchParams,
            signal: AbortSignal.timeout(30_000)
          })
        : await fetch(url, { signal: AbortSignal.timeout(20_000), cache: 'no-store' });
  } catch (cause) {
    throw new AppError('UPSTREAM', 'Couldn’t reach Instagram/Facebook', { cause });
  }
  const body = (await response.json().catch(() => ({}))) as T & GraphError;
  if (!response.ok || body.error) {
    const code = body.error?.code;
    if (code === 190 || code === 102) {
      throw new AppError(
        'INVALID',
        'Instagram/Facebook signed the app out. Tap Connect to reconnect.'
      );
    }
    if (code === 10 || code === 200) {
      throw new AppError(
        'INVALID',
        'The app is missing a permission. Reconnect and allow every permission it asks for.'
      );
    }
    if (code === 4 || code === 17 || code === 32 || code === 613) {
      throw new AppError('INVALID', 'Meta is limiting requests right now. Try again in an hour.');
    }
    // Meta's own explanation for the person, e.g. a photo with the wrong shape.
    if (body.error?.error_user_msg) throw new AppError('INVALID', body.error.error_user_msg);
    throw new AppError('UPSTREAM', `Meta API error ${code ?? response.status}`, {
      cause: body.error
    });
  }
  return body;
}

/** Code from the login redirect → a page token that doesn't expire, plus the accounts. */
export async function exchangeCode(
  app: MetaApp,
  code: string,
  redirectUri: string
): Promise<{ pageId: string; pageToken: string; instagramId: string | null }> {
  const short = await graph<{ access_token: string }>(
    'oauth/access_token',
    { client_id: app.appId, client_secret: app.appSecret, redirect_uri: redirectUri, code },
    null
  );
  const long = await graph<{ access_token: string }>(
    'oauth/access_token',
    {
      grant_type: 'fb_exchange_token',
      client_id: app.appId,
      client_secret: app.appSecret,
      fb_exchange_token: short.access_token
    },
    null
  );
  const pages = await graph<{
    data: {
      id: string;
      access_token?: string;
      instagram_business_account?: { id: string };
    }[];
  }>(
    'me/accounts',
    { fields: 'id,name,access_token,instagram_business_account{id}', limit: '50' },
    { token: long.access_token, appSecret: app.appSecret }
  );
  const usable = pages.data.filter((p) => p.access_token);
  const page = usable.find((p) => p.instagram_business_account) ?? usable[0];
  if (!page?.access_token) {
    throw new AppError(
      'INVALID',
      'No Facebook Page came through. Reconnect and tick your salon’s Page and Instagram account.'
    );
  }
  return {
    pageId: page.id,
    pageToken: page.access_token,
    instagramId: page.instagram_business_account?.id ?? null
  };
}

export type PlatformPull = {
  account: {
    externalId: string;
    username: string | null;
    followers: number | null;
    postsCount: number | null;
  };
  posts: SocialPostInput[];
};

const IG_TYPE: Record<string, SocialPostInput['mediaType']> = {
  IMAGE: 'post',
  CAROUSEL_ALBUM: 'carousel',
  VIDEO: 'video',
  REELS: 'reel',
  STORY: 'story'
};

const POSTS = 25;

export async function pullInstagram(instagramId: string, auth: GraphAuth): Promise<PlatformPull> {
  const [profile, media] = await Promise.all([
    graph<{ username?: string; followers_count?: number; media_count?: number }>(
      instagramId,
      { fields: 'username,followers_count,media_count' },
      auth
    ),
    graph<{
      data: {
        id: string;
        caption?: string;
        media_type?: string;
        media_product_type?: string;
        permalink?: string;
        timestamp: string;
        like_count?: number;
        comments_count?: number;
      }[];
    }>(
      `${instagramId}/media`,
      {
        fields:
          'id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count',
        limit: String(POSTS)
      },
      auth
    )
  ]);
  const posts = await Promise.all(
    media.data.map(async (m): Promise<SocialPostInput> => {
      const insights = await instagramInsights(m.id, auth);
      return {
        platform: 'instagram',
        externalId: m.id,
        postedAt: m.timestamp,
        mediaType: IG_TYPE[m.media_product_type ?? ''] ?? IG_TYPE[m.media_type ?? ''] ?? 'post',
        caption: m.caption?.slice(0, 2200) ?? null,
        permalink: m.permalink?.startsWith('https://') ? m.permalink : null,
        likes: m.like_count ?? 0,
        comments: m.comments_count ?? 0,
        ...insights
      };
    })
  );
  return {
    account: {
      externalId: instagramId,
      username: profile.username ?? null,
      followers: profile.followers_count ?? null,
      postsCount: profile.media_count ?? null
    },
    posts
  };
}

// Available metrics vary by post type and age, so ask for all, then fall back.
const IG_METRICS = [
  ['reach', 'saved', 'shares', 'views'],
  ['reach', 'saved']
];

async function instagramInsights(
  mediaId: string,
  auth: GraphAuth
): Promise<Pick<SocialPostInput, 'saves' | 'shares' | 'reach' | 'views'>> {
  for (const metrics of IG_METRICS) {
    try {
      const result = await graph<{ data: { name: string; values?: { value: number }[] }[] }>(
        `${mediaId}/insights`,
        { metric: metrics.join(',') },
        auth
      );
      const value = (name: string) => {
        const v = result.data.find((d) => d.name === name)?.values?.[0]?.value;
        return typeof v === 'number' ? v : null;
      };
      return {
        reach: value('reach'),
        saves: value('saved'),
        shares: value('shares'),
        views: value('views')
      };
    } catch {
      // Try the smaller set, then go without insights for this post.
    }
  }
  return { reach: null, saves: null, shares: null, views: null };
}

export async function pullFacebook(pageId: string, auth: GraphAuth): Promise<PlatformPull> {
  const [page, feed] = await Promise.all([
    graph<{ name?: string; followers_count?: number; fan_count?: number }>(
      pageId,
      { fields: 'name,followers_count,fan_count' },
      auth
    ),
    graph<{
      data: {
        id: string;
        message?: string;
        created_time: string;
        permalink_url?: string;
        shares?: { count?: number };
        reactions?: { summary?: { total_count?: number } };
        comments?: { summary?: { total_count?: number } };
      }[];
    }>(
      `${pageId}/posts`,
      {
        fields:
          'id,message,created_time,permalink_url,shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)',
        limit: String(POSTS)
      },
      auth
    )
  ]);
  return {
    account: {
      externalId: pageId,
      username: page.name ?? null,
      followers: page.followers_count ?? page.fan_count ?? null,
      postsCount: null
    },
    posts: feed.data.map((p) => ({
      platform: 'facebook',
      externalId: p.id,
      postedAt: p.created_time,
      mediaType: 'post',
      caption: p.message?.slice(0, 2200) ?? null,
      permalink: p.permalink_url?.startsWith('https://') ? p.permalink_url : null,
      likes: p.reactions?.summary?.total_count ?? 0,
      comments: p.comments?.summary?.total_count ?? 0,
      saves: null,
      shares: p.shares?.count ?? 0,
      reach: null,
      views: null
    }))
  };
}

export type PulledComment = {
  externalId: string;
  postExternalId: string;
  username: string | null;
  body: string;
  commentedAt: string;
  /** True when the account already answered in the thread. */
  answered: boolean;
};

/** Recent comments on her latest posts, skipping her own. */
export async function pullInstagramComments(
  postIds: string[],
  ownUsername: string | null,
  auth: GraphAuth
): Promise<PulledComment[]> {
  const own = ownUsername?.toLowerCase() ?? null;
  const out: PulledComment[] = [];
  for (const postId of postIds) {
    const result = await graph<{
      data: {
        id: string;
        text?: string;
        username?: string;
        timestamp: string;
        replies?: { data?: { username?: string }[] };
      }[];
    }>(
      `${postId}/comments`,
      { fields: 'id,text,username,timestamp,replies{username}', limit: '50' },
      auth
    );
    for (const c of result.data) {
      if (own && c.username?.toLowerCase() === own) continue;
      out.push({
        externalId: c.id,
        postExternalId: postId,
        username: c.username ?? null,
        body: (c.text ?? '').slice(0, 2200),
        commentedAt: c.timestamp,
        answered: Boolean(own && c.replies?.data?.some((r) => r.username?.toLowerCase() === own))
      });
    }
  }
  return out;
}

/** Posts a public reply under a comment. Returns the reply's id. */
export async function replyToComment(
  commentId: string,
  message: string,
  auth: GraphAuth
): Promise<string> {
  const result = await graph<{ id: string }>(`${commentId}/replies`, { message }, auth, 'POST');
  return result.id;
}
