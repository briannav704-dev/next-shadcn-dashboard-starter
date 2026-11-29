import { addDays, dayKey } from '@/lib/dates';
import type { RowOf } from '@/server/entities/definitions';

export type SocialPost = RowOf<'kouture.social_posts'>;
/** A post as pulled from a platform, before it's stored. */
export type SocialPostInput = Omit<SocialPost, 'id'>;
export type SocialAccount = RowOf<'kouture.social_accounts'>;
export type FollowerPoint = RowOf<'kouture.social_followers'>;
export type Platform = SocialPost['platform'];

export const PLATFORM_LABEL: Record<Platform, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok'
};

export const MEDIA_LABEL: Record<SocialPost['mediaType'], string> = {
  post: 'Photo posts',
  carousel: 'Carousels',
  reel: 'Reels',
  video: 'Videos',
  story: 'Stories'
};

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Likes, comments, saves and shares: everything a viewer did on purpose. */
export function engagement(p: Pick<SocialPost, 'likes' | 'comments' | 'saves' | 'shares'>): number {
  return p.likes + p.comments + (p.saves ?? 0) + (p.shares ?? 0);
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export type PlatformSummary = {
  platform: Platform;
  username: string | null;
  followers: number | null;
  /** Change over the last 30 days, when there's a count from back then. */
  followerChange30: number | null;
  postsLast30: number;
  daysSinceLastPost: number | null;
  medianEngagement: number;
  /** Engagement per follower on a typical recent post. */
  engagementRate: number | null;
  topPosts: SocialPost[];
  bestType: { type: SocialPost['mediaType']; median: number; count: number } | null;
  bestWeekday: string | null;
};

export function summarize(input: {
  account: Pick<SocialAccount, 'platform' | 'username' | 'followers'>;
  posts: SocialPost[];
  followers: FollowerPoint[];
  now: Date;
  timeZone: string;
}): PlatformSummary {
  const { account, now, timeZone } = input;
  const today = dayKey(now, timeZone);
  const posts = input.posts
    .filter((p) => p.platform === account.platform)
    .toSorted((a, b) => b.postedAt.localeCompare(a.postedAt));
  const since30 = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const recent = posts.filter((p) => p.postedAt >= since30);
  // A post needs a couple of days to collect its numbers, so typical
  // performance is judged on the latest 12 posts older than 48 hours.
  const settled = posts
    .filter((p) => p.postedAt <= new Date(now.getTime() - 2 * 86_400_000).toISOString())
    .slice(0, 12);
  const medianEngagement = median(settled.map(engagement));

  const history = input.followers
    .filter((f) => f.platform === account.platform)
    .toSorted((a, b) => a.day.localeCompare(b.day));
  const cutoff = addDays(today, -30);
  const then = history.filter((f) => f.day <= cutoff).at(-1) ?? null;
  const followerChange30 =
    account.followers !== null && then ? account.followers - then.followers : null;

  const byType = new Map<SocialPost['mediaType'], number[]>();
  for (const p of settled)
    byType.set(p.mediaType, [...(byType.get(p.mediaType) ?? []), engagement(p)]);
  const types = [...byType.entries()]
    .filter(([, values]) => values.length >= 2)
    .map(([type, values]) => ({ type, median: median(values), count: values.length }))
    .toSorted((a, b) => b.median - a.median);

  const byDay = new Map<number, number[]>();
  for (const p of posts.slice(0, 25)) {
    const weekday = new Date(`${dayKey(new Date(p.postedAt), timeZone)}T12:00:00Z`).getUTCDay();
    byDay.set(weekday, [...(byDay.get(weekday) ?? []), engagement(p)]);
  }
  const days = [...byDay.entries()]
    .filter(([, values]) => values.length >= 2)
    .toSorted((a, b) => median(b[1]) - median(a[1]));

  const last = posts[0];
  return {
    platform: account.platform,
    username: account.username,
    followers: account.followers,
    followerChange30,
    postsLast30: recent.length,
    daysSinceLastPost: last
      ? Math.floor((now.getTime() - Date.parse(last.postedAt)) / 86_400_000)
      : null,
    medianEngagement,
    engagementRate:
      account.followers && settled.length >= 3 ? medianEngagement / account.followers : null,
    topPosts: recent.toSorted((a, b) => engagement(b) - engagement(a)).slice(0, 3),
    bestType: types.length >= 2 ? types[0] : null,
    bestWeekday: days.length >= 2 ? WEEKDAYS[days[0][0]] : null
  };
}

/** First words of a caption, for lists. */
export function captionPreview(caption: string | null, words = 8): string {
  if (!caption?.trim()) return 'Untitled post';
  const parts = caption.trim().split(/\s+/);
  return parts.length > words ? `${parts.slice(0, words).join(' ')}…` : parts.join(' ');
}
