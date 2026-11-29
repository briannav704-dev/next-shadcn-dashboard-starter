import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  exchangeInstagramCode,
  instagramAuthorizeUrl
} from '@/features/social/server/instagram-login';

const APP = { appId: '123456789', appSecret: '0123456789abcdef0123456789abcdef' };
const REDIRECT = 'https://example.com/api/social/instagram/callback';

afterEach(() => vi.unstubAllGlobals());

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

describe('Instagram Login', () => {
  it('asks for read and publish access with a state', () => {
    const url = new URL(instagramAuthorizeUrl(APP, REDIRECT, 'st4te'));
    expect(url.origin + url.pathname).toBe('https://www.instagram.com/oauth/authorize');
    expect(url.searchParams.get('scope')).toBe(
      'instagram_business_basic,instagram_business_manage_insights,instagram_business_content_publish'
    );
    expect(url.searchParams.get('state')).toBe('st4te');
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT);
  });

  for (const [shape, body] of [
    ['flat', { access_token: 'short', user_id: 17841 }],
    ['wrapped', { data: [{ access_token: 'short', user_id: '17841' }] }]
  ] as const) {
    it(`swaps the code for a 60-day token (${shape} response)`, async () => {
      const calls: string[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string | URL, init?: RequestInit) => {
          const url = String(input);
          calls.push(url);
          if (url.startsWith('https://api.instagram.com/oauth/access_token')) {
            expect(String(init?.body)).toContain('code=abc');
            return json(body);
          }
          return json({ access_token: 'long', expires_in: 5_184_000 });
        })
      );
      const result = await exchangeInstagramCode(APP, 'abc#_', REDIRECT);
      expect(result.token).toBe('long');
      expect(result.userId).toBe('17841');
      expect(calls[1]).toMatch(
        /^https:\/\/graph\.instagram\.com\/access_token\?grant_type=ig_exchange_token&client_secret=/
      );
      expect(calls[1]).not.toContain('appsecret_proof');
    });
  }

  it('reports a refused login without leaking details', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ error_message: 'bad code' }, 400))
    );
    await expect(exchangeInstagramCode(APP, 'abc', REDIRECT)).rejects.toThrow(
      'Instagram didn’t accept the login'
    );
  });
});
