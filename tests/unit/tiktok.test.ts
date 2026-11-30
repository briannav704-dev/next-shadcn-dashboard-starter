import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  exchangeTikTokCode,
  publishTikTokVideo,
  pullTikTok,
  tiktokAuthorizeUrl
} from '@/features/social/server/tiktok';

const APP = { clientKey: 'awkey1234567', clientSecret: 'secretsecretsecret12' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

afterEach(() => vi.unstubAllGlobals());

describe('TikTok', () => {
  it('asks for profile, stats, videos and posting', () => {
    const url = new URL(
      tiktokAuthorizeUrl(APP, 'https://app.example/api/social/tiktok/callback', 's')
    );
    expect(url.origin + url.pathname).toBe('https://www.tiktok.com/v2/auth/authorize/');
    expect(url.searchParams.get('scope')).toBe(
      'user.info.basic,user.info.stats,video.list,video.publish'
    );
    expect(url.searchParams.get('client_key')).toBe(APP.clientKey);
  });

  it('swaps the code for tokens with their expiry', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        json({
          access_token: 'act',
          refresh_token: 'rft',
          expires_in: 86400,
          refresh_expires_in: 31536000,
          open_id: 'open123'
        })
      )
    );
    const now = new Date('2026-12-01T00:00:00Z');
    const tokens = await exchangeTikTokCode(APP, 'code', 'https://x/cb', now);
    expect(tokens).toMatchObject({ access: 'act', refresh: 'rft', openId: 'open123' });
    expect(tokens.accessExpiresAt).toBe('2026-12-02T00:00:00.000Z');
  });

  it('maps her profile and videos', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) =>
        String(input).includes('/user/info/')
          ? json({
              data: {
                user: { open_id: 'o1', username: 'kouture', follower_count: 900, video_count: 40 }
              },
              error: { code: 'ok' }
            })
          : json({
              data: {
                videos: [
                  {
                    id: 'v1',
                    video_description: 'Chrome set',
                    create_time: 1764547200,
                    share_url: 'https://www.tiktok.com/@kouture/video/v1',
                    view_count: 5000,
                    like_count: 300,
                    comment_count: 12,
                    share_count: 9
                  }
                ]
              },
              error: { code: 'ok' }
            })
      )
    );
    const pulled = await pullTikTok('act');
    expect(pulled.account).toEqual({
      externalId: 'o1',
      username: 'kouture',
      followers: 900,
      postsCount: 40
    });
    expect(pulled.posts[0]).toMatchObject({
      platform: 'tiktok',
      mediaType: 'video',
      caption: 'Chrome set',
      views: 5000,
      likes: 300,
      shares: 9
    });
  });

  it('uploads the video in one piece with her choices', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        calls.push({ url: String(input), init });
        if (String(input).includes('/post/publish/video/init/')) {
          return json({
            data: { publish_id: 'p1', upload_url: 'https://upload.example/u' },
            error: { code: 'ok' }
          });
        }
        return new Response(null, { status: 201 });
      })
    );
    const id = await publishTikTokVideo(
      'act',
      { bytes: new ArrayBuffer(1000), contentType: 'video/mp4' },
      {
        caption: 'Hi',
        privacyLevel: 'SELF_ONLY',
        allowComments: true,
        allowDuet: false,
        allowStitch: false,
        ownBrand: true
      }
    );
    expect(id).toBe('p1');
    const body = JSON.parse(String(calls[0].init?.body));
    expect(body.post_info).toEqual({
      title: 'Hi',
      privacy_level: 'SELF_ONLY',
      disable_comment: false,
      disable_duet: true,
      disable_stitch: true,
      brand_organic_toggle: true
    });
    expect(body.source_info).toEqual({
      source: 'FILE_UPLOAD',
      video_size: 1000,
      chunk_size: 1000,
      total_chunk_count: 1
    });
    expect((calls[1].init?.headers as Record<string, string>)['content-range']).toBe(
      'bytes 0-999/1000'
    );
  });

  it('explains the private-account rule for unapproved apps', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        json({ error: { code: 'unaudited_client_can_only_post_to_private_accounts' } }, 403)
      )
    );
    await expect(
      publishTikTokVideo(
        'act',
        { bytes: new ArrayBuffer(10), contentType: 'video/mp4' },
        {
          caption: '',
          privacyLevel: 'SELF_ONLY',
          allowComments: false,
          allowDuet: false,
          allowStitch: false,
          ownBrand: false
        }
      )
    ).rejects.toThrow(/private TikTok account/);
  });
});
