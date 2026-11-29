import 'server-only';

import { AppError } from '@/server/errors';

import { graph } from './meta';

// Instagram API with Instagram Login: for a professional Instagram account that
// isn't linked to a Facebook Page. Tokens last 60 days; the sync refreshes them.

export const INSTAGRAM_STATE_COOKIE = 'kouture_ig_state';

export const INSTAGRAM_SCOPES = [
  'instagram_business_basic',
  'instagram_business_manage_insights',
  'instagram_business_content_publish'
];

export type InstagramApp = { appId: string; appSecret: string };

export function instagramAuthorizeUrl(
  app: InstagramApp,
  redirectUri: string,
  state: string
): string {
  const url = new URL('https://www.instagram.com/oauth/authorize');
  url.searchParams.set('client_id', app.appId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', INSTAGRAM_SCOPES.join(','));
  url.searchParams.set('state', state);
  url.searchParams.set('enable_fb_login', '0');
  return url.toString();
}

type ShortToken = { access_token: string; user_id: string | number };

/** Code from the login redirect → a 60-day token and the account id. */
export async function exchangeInstagramCode(
  app: InstagramApp,
  code: string,
  redirectUri: string
): Promise<{ token: string; userId: string; expiresAt: string }> {
  let response: Response;
  try {
    response = await fetch('https://api.instagram.com/oauth/access_token', {
      method: 'POST',
      body: new URLSearchParams({
        client_id: app.appId,
        client_secret: app.appSecret,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
        // Instagram appends "#_" to the code in some redirects.
        code: code.replace(/#_$/, '')
      }),
      signal: AbortSignal.timeout(20_000)
    });
  } catch (cause) {
    throw new AppError('UPSTREAM', 'Couldn’t reach Instagram', { cause });
  }
  const body = (await response.json().catch(() => ({}))) as
    | ShortToken
    | { data?: ShortToken[]; error_message?: string };
  // Older responses are flat; newer ones wrap the token in `data`.
  const short = 'access_token' in body ? body : body.data?.[0];
  if (!response.ok || !short?.access_token) {
    throw new AppError('UPSTREAM', 'Instagram didn’t accept the login', { cause: body });
  }
  const long = await graph<{ access_token: string; expires_in?: number }>(
    '/access_token',
    { grant_type: 'ig_exchange_token', client_secret: app.appSecret },
    { token: short.access_token, appSecret: app.appSecret, host: 'instagram' }
  );
  return {
    token: long.access_token,
    userId: String(short.user_id),
    expiresAt: expiry(long.expires_in)
  };
}

/** Extends a long-lived token by another 60 days. It must be at least a day old. */
export async function refreshInstagramToken(
  token: string,
  appSecret: string
): Promise<{ token: string; expiresAt: string }> {
  const result = await graph<{ access_token: string; expires_in?: number }>(
    '/refresh_access_token',
    { grant_type: 'ig_refresh_token' },
    { token, appSecret, host: 'instagram' }
  );
  return { token: result.access_token, expiresAt: expiry(result.expires_in) };
}

function expiry(seconds: number | undefined): string {
  return new Date(Date.now() + (seconds ?? 60 * 86_400) * 1000).toISOString();
}
