import 'server-only';

import { AppError } from '@/server/errors';

import type { PlatformPull } from './meta';

// TikTok: Login Kit for the connection, Display API for the owner's own stats,
// Content Posting API (Direct Post) for videos she chooses to publish. Access
// tokens last a day and are refreshed with the year-long refresh token.

export const TIKTOK_STATE_COOKIE = 'kouture_tiktok_state';
export const TIKTOK_SCOPES = ['user.info.basic', 'user.info.stats', 'video.list', 'video.publish'];
const API = 'https://open.tiktokapis.com/v2';

export type TikTokApp = { clientKey: string; clientSecret: string };
export type TikTokTokens = {
  access: string;
  refresh: string;
  accessExpiresAt: string;
  refreshExpiresAt: string;
  openId: string;
};

export function tiktokAuthorizeUrl(app: TikTokApp, redirectUri: string, state: string): string {
  const url = new URL('https://www.tiktok.com/v2/auth/authorize/');
  url.searchParams.set('client_key', app.clientKey);
  url.searchParams.set('scope', TIKTOK_SCOPES.join(','));
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('state', state);
  return url.toString();
}

type TokenResponse = {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_expires_in?: number;
  open_id?: string;
  error?: string;
  error_description?: string;
};

async function tokenRequest(form: Record<string, string>, now: Date): Promise<TikTokTokens> {
  let response: Response;
  try {
    response = await fetch(`${API}/oauth/token/`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form),
      signal: AbortSignal.timeout(20_000)
    });
  } catch (cause) {
    throw new AppError('UPSTREAM', 'Couldn’t reach TikTok', { cause });
  }
  const body = (await response.json().catch(() => ({}))) as TokenResponse;
  if (!response.ok || !body.access_token || !body.refresh_token || !body.open_id) {
    if (body.error === 'invalid_grant') {
      throw new AppError('INVALID', 'TikTok signed the app out. Tap Connect TikTok to reconnect.');
    }
    throw new AppError('UPSTREAM', 'TikTok didn’t accept the login', { cause: body.error });
  }
  const at = (seconds: number | undefined, fallback: number) =>
    new Date(now.getTime() + (seconds ?? fallback) * 1000).toISOString();
  return {
    access: body.access_token,
    refresh: body.refresh_token,
    accessExpiresAt: at(body.expires_in, 86_400),
    refreshExpiresAt: at(body.refresh_expires_in, 365 * 86_400),
    openId: body.open_id
  };
}

export function exchangeTikTokCode(
  app: TikTokApp,
  code: string,
  redirectUri: string,
  now = new Date()
): Promise<TikTokTokens> {
  return tokenRequest(
    {
      client_key: app.clientKey,
      client_secret: app.clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri
    },
    now
  );
}

export function refreshTikTokToken(
  app: TikTokApp,
  refreshToken: string,
  now = new Date()
): Promise<TikTokTokens> {
  return tokenRequest(
    {
      client_key: app.clientKey,
      client_secret: app.clientSecret,
      grant_type: 'refresh_token',
      refresh_token: refreshToken
    },
    now
  );
}

type Envelope<T> = { data?: T; error?: { code?: string; message?: string } };

async function api<T>(
  path: string,
  token: string,
  init: { query?: Record<string, string>; body?: unknown } = {}
): Promise<T> {
  const url = new URL(`${API}/${path}`);
  for (const [k, v] of Object.entries(init.query ?? {})) url.searchParams.set(k, v);
  let response: Response;
  try {
    response = await fetch(url, {
      method: init.body === undefined ? 'GET' : 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        ...(init.body === undefined ? {} : { 'content-type': 'application/json; charset=UTF-8' })
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(30_000),
      cache: 'no-store'
    });
  } catch (cause) {
    throw new AppError('UPSTREAM', 'Couldn’t reach TikTok', { cause });
  }
  const body = (await response.json().catch(() => ({}))) as Envelope<T>;
  const code = body.error?.code;
  if (!response.ok || (code && code !== 'ok')) {
    throw tiktokError(code, response.status);
  }
  return body.data as T;
}

function tiktokError(code: string | undefined, status: number): AppError {
  switch (code) {
    case 'access_token_invalid':
    case 'access_token_expired':
      return new AppError('INVALID', 'TikTok signed the app out. Tap Connect TikTok to reconnect.');
    case 'scope_not_authorized':
    case 'scope_permission_missed':
      return new AppError(
        'INVALID',
        'TikTok is missing a permission. Reconnect and allow everything it asks for.'
      );
    case 'unaudited_client_can_only_post_to_private_accounts':
      return new AppError(
        'INVALID',
        'Until TikTok approves the app, it can only post to a private TikTok account. Set your account to private in TikTok, or wait for approval.'
      );
    case 'spam_risk_too_many_posts':
    case 'spam_risk_user_banned_from_posting':
    case 'rate_limit_exceeded':
      return new AppError('INVALID', 'TikTok is limiting posts right now. Try again later.');
    case 'privacy_level_option_mismatch':
      return new AppError(
        'INVALID',
        'Pick who can see the video again; your TikTok settings changed.'
      );
    default:
      return new AppError('UPSTREAM', `TikTok API error ${code ?? status}`);
  }
}

const USER_FIELDS =
  'open_id,display_name,username,follower_count,likes_count,video_count,avatar_url';
const VIDEO_FIELDS =
  'id,title,video_description,create_time,share_url,view_count,like_count,comment_count,share_count';

/** Her profile numbers and latest videos, in the same shape as Instagram's. */
export async function pullTikTok(token: string): Promise<PlatformPull> {
  const [{ user }, list] = await Promise.all([
    api<{
      user: {
        open_id: string;
        display_name?: string;
        username?: string;
        follower_count?: number;
        video_count?: number;
      };
    }>('user/info/', token, { query: { fields: USER_FIELDS } }),
    api<{
      videos?: {
        id: string;
        title?: string;
        video_description?: string;
        create_time: number;
        share_url?: string;
        view_count?: number;
        like_count?: number;
        comment_count?: number;
        share_count?: number;
      }[];
    }>('video/list/', token, { query: { fields: VIDEO_FIELDS }, body: { max_count: 20 } })
  ]);
  return {
    account: {
      externalId: user.open_id,
      username: user.username ?? user.display_name ?? null,
      followers: user.follower_count ?? null,
      postsCount: user.video_count ?? null
    },
    posts: (list.videos ?? []).map((v) => ({
      platform: 'tiktok',
      externalId: v.id,
      postedAt: new Date(v.create_time * 1000).toISOString(),
      mediaType: 'video',
      caption: (v.video_description || v.title || null)?.slice(0, 2200) ?? null,
      permalink: v.share_url?.startsWith('https://') ? v.share_url : null,
      likes: v.like_count ?? 0,
      comments: v.comment_count ?? 0,
      saves: null,
      shares: v.share_count ?? 0,
      reach: null,
      views: v.view_count ?? null
    }))
  };
}

export type CreatorInfo = {
  nickname: string;
  username: string | null;
  privacyOptions: string[];
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  maxDurationSec: number | null;
};

/** TikTok requires showing these before every post: who's posting and what's allowed. */
export async function tiktokCreatorInfo(token: string): Promise<CreatorInfo> {
  const data = await api<{
    creator_nickname?: string;
    creator_username?: string;
    privacy_level_options?: string[];
    comment_disabled?: boolean;
    duet_disabled?: boolean;
    stitch_disabled?: boolean;
    max_video_post_duration_sec?: number;
  }>('post/publish/creator_info/query/', token, { body: {} });
  return {
    nickname: data.creator_nickname ?? 'Your account',
    username: data.creator_username ?? null,
    privacyOptions: data.privacy_level_options ?? ['SELF_ONLY'],
    commentDisabled: Boolean(data.comment_disabled),
    duetDisabled: Boolean(data.duet_disabled),
    stitchDisabled: Boolean(data.stitch_disabled),
    maxDurationSec: data.max_video_post_duration_sec ?? null
  };
}

export type TikTokPostOptions = {
  caption: string;
  privacyLevel: string;
  allowComments: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  /** She's promoting her own business (TikTok's "Your brand" disclosure). */
  ownBrand: boolean;
};

/**
 * Direct Post with the file uploaded in one piece (our videos are ≤50 MB, under
 * TikTok's single-chunk limit). Returns the publish id; TikTok finishes in the
 * background and the video appears on her profile a minute or so later.
 */
export async function publishTikTokVideo(
  token: string,
  video: { bytes: ArrayBuffer; contentType: string },
  options: TikTokPostOptions
): Promise<string> {
  const size = video.bytes.byteLength;
  const init = await api<{ publish_id: string; upload_url: string }>(
    'post/publish/video/init/',
    token,
    {
      body: {
        post_info: {
          title: options.caption.slice(0, 2200),
          privacy_level: options.privacyLevel,
          disable_comment: !options.allowComments,
          disable_duet: !options.allowDuet,
          disable_stitch: !options.allowStitch,
          brand_organic_toggle: options.ownBrand
        },
        source_info: {
          source: 'FILE_UPLOAD',
          video_size: size,
          chunk_size: size,
          total_chunk_count: 1
        }
      }
    }
  );
  let response: Response;
  try {
    response = await fetch(init.upload_url, {
      method: 'PUT',
      headers: {
        'content-type': video.contentType,
        'content-range': `bytes 0-${size - 1}/${size}`
      },
      body: video.bytes,
      signal: AbortSignal.timeout(50_000)
    });
  } catch (cause) {
    throw new AppError('UPSTREAM', 'The upload to TikTok didn’t finish', { cause });
  }
  if (!response.ok) throw new AppError('UPSTREAM', `TikTok upload failed (${response.status})`);
  return init.publish_id;
}
