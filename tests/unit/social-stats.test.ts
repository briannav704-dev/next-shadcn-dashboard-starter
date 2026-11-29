import { describe, expect, it } from 'vitest';

import { captionPreview, engagement, summarize } from '@/features/social/lib/stats';

const NOW = new Date('2026-11-24T15:00:00Z');
const TZ = 'America/New_York';
let seq = 0;
function post(daysAgo: number, likes: number, mediaType: 'post' | 'reel' = 'post') {
  seq++;
  return {
    id: `p${seq}`,
    platform: 'instagram' as const,
    externalId: `ig${seq}`,
    postedAt: new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString(),
    mediaType,
    caption: null,
    permalink: null,
    likes,
    comments: 0,
    saves: null,
    shares: null,
    reach: null,
    views: null
  };
}

describe('social stats', () => {
  it('adds up everything a viewer did on purpose', () => {
    expect(engagement({ likes: 10, comments: 2, saves: 3, shares: null })).toBe(15);
  });

  it('finds the best format and day from settled posts', () => {
    const posts = [
      post(1, 999, 'reel'), // too new to judge typical performance
      post(3, 80, 'reel'),
      post(10, 90, 'reel'),
      post(4, 20),
      post(11, 25),
      post(17, 22, 'reel'),
      post(18, 18)
    ];
    const summary = summarize({
      account: { platform: 'instagram', username: 'k', followers: 1000 },
      posts,
      followers: [],
      now: NOW,
      timeZone: TZ
    });
    expect(summary.bestType).toEqual({ type: 'reel', median: 80, count: 3 });
    expect(summary.topPosts[0].likes).toBe(999);
    expect(summary.postsLast30).toBe(7);
    expect(summary.daysSinceLastPost).toBe(1);
    expect(summary.followerChange30).toBeNull();
    expect(summary.engagementRate).toBeCloseTo(0.025);
  });

  it('shortens captions for lists', () => {
    expect(captionPreview('one two three four five', 3)).toBe('one two three…');
    expect(captionPreview('  ')).toBe('Untitled post');
  });
});
