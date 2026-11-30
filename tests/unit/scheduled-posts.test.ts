import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SECRET = '0123456789abcdef0123456789abcdef';
const finish = vi.fn();
const claimDue = vi.fn();

vi.mock('@/server/data/scheduler-repository', () => ({
  createSchedulerRepository: () => ({ claimDue, finish, saveToken: vi.fn() })
}));

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  vi.stubEnv('META_APP_SECRET', SECRET);
  finish.mockReset().mockResolvedValue(undefined);
  claimDue.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('scheduled posts', () => {
  it('derives a stable secret from the app secret', async () => {
    const { schedulerSecret } = await import('@/features/social/server/scheduler');
    expect(schedulerSecret()).toMatch(/^[0-9a-f]{64}$/);
    expect(schedulerSecret()).toBe(schedulerSecret());
    expect(schedulerSecret()).not.toContain(SECRET);
  });

  it('publishes due posts and reports the link back', async () => {
    const { seal } = await import('@/server/secret-box');
    const { publishDuePosts } = await import('@/features/social/server/scheduler');
    claimDue.mockResolvedValue([
      {
        id: 'sched1',
        itemId: 'item1',
        mediaUrl: 'https://storage.example.com/signed.jpg',
        mediaKind: 'image',
        media: [{ url: 'https://storage.example.com/signed.jpg', kind: 'image' }],
        caption: 'Chrome ✨',
        tokenPlatform: 'meta',
        tokenCiphertext: seal('EAAtoken', SECRET, 'meta-page-token'),
        tokenExpiresAt: null,
        instagramId: '1784'
      }
    ]);
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push(`${init?.method ?? 'GET'} ${url.split('?')[0]}`);
        if (url.endsWith('/1784/media')) {
          expect(String(init?.body)).toContain('image_url=https');
          expect(String(init?.body)).toContain('access_token=EAAtoken');
          return json({ id: 'c1' });
        }
        if (url.includes('/c1?')) return json({ status_code: 'FINISHED' });
        if (url.endsWith('/1784/media_publish')) return json({ id: 'm1' });
        if (url.includes('/m1?')) return json({ permalink: 'https://www.instagram.com/p/abc/' });
        return json({ error: { code: 1 } }, 400);
      })
    );
    expect(await publishDuePosts()).toEqual({ posted: 1, failed: 0 });
    expect(finish).toHaveBeenCalledWith('sched1', {
      ok: true,
      postUrl: 'https://www.instagram.com/p/abc/'
    });
    expect(calls[0]).toBe('POST https://graph.facebook.com/v24.0/1784/media');
  });

  it('reports a refusal so it can retry', async () => {
    const { publishDuePosts } = await import('@/features/social/server/scheduler');
    claimDue.mockResolvedValue([
      {
        id: 'sched2',
        itemId: 'item2',
        mediaUrl: 'https://x/y.jpg',
        mediaKind: 'image',
        media: [{ url: 'https://x/y.jpg', kind: 'image' }],
        caption: 'Hi',
        tokenPlatform: null,
        tokenCiphertext: null,
        tokenExpiresAt: null,
        instagramId: null
      }
    ]);
    expect(await publishDuePosts()).toEqual({ posted: 0, failed: 1 });
    expect(finish).toHaveBeenCalledWith('sched2', {
      ok: false,
      error: expect.stringContaining('Reconnect')
    });
  });

  it('posts several slides as one carousel', async () => {
    const { seal } = await import('@/server/secret-box');
    const { publishDuePosts } = await import('@/features/social/server/scheduler');
    claimDue.mockResolvedValue([
      {
        id: 'sched3',
        itemId: 'item3',
        mediaUrl: 'https://s/1.jpg',
        mediaKind: 'image',
        media: [
          { url: 'https://s/1.jpg', kind: 'image' },
          { url: 'https://s/2.mp4', kind: 'video' }
        ],
        caption: 'Two looks',
        tokenPlatform: 'meta',
        tokenCiphertext: seal('EAAtoken', SECRET, 'meta-page-token'),
        tokenExpiresAt: null,
        instagramId: '1784'
      }
    ]);
    const bodies: string[] = [];
    let n = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/1784/media')) {
          bodies.push(String(init?.body));
          n++;
          return json({ id: `c${n}` });
        }
        if (url.includes('fields=status_code')) return json({ status_code: 'FINISHED' });
        if (url.endsWith('/1784/media_publish')) {
          expect(String(init?.body)).toContain('creation_id=c3');
          return json({ id: 'm3' });
        }
        if (url.includes('/m3?')) return json({ permalink: 'https://www.instagram.com/p/xyz/' });
        return json({ error: { code: 1 } }, 400);
      })
    );
    expect(await publishDuePosts()).toEqual({ posted: 1, failed: 0 });
    expect(bodies[0]).toContain('is_carousel_item=true');
    expect(bodies[1]).toContain('media_type=VIDEO');
    expect(bodies[2]).toContain('media_type=CAROUSEL');
    expect(bodies[2]).toContain('children=c1%2Cc2');
    expect(bodies[2]).toContain('caption=Two+looks');
  });
});
