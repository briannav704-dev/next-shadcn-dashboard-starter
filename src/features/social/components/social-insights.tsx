import Link from 'next/link';

import { Icons } from '@/components/icons';
import { EmptyNote } from '@/components/lux/empty-note';
import { SectionCard } from '@/components/lux/section-card';
import { AGENTS } from '@/features/team/agents';

import {
  MEDIA_LABEL,
  PLATFORM_LABEL,
  type PlatformSummary,
  type SocialAccount,
  captionPreview,
  engagement
} from '../lib/stats';

import {
  ConnectButton,
  DisconnectMetaButton,
  DisconnectTikTokButton,
  PasteInstagramToken,
  SyncSocialButton
} from './social-controls';

const linda = AGENTS.social_media_manager;

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className='bg-muted/40 rounded-xl px-3 py-2.5'>
      <p className='text-muted-foreground text-xs'>{label}</p>
      <p className='font-display mt-0.5 text-2xl tabular-nums'>{value}</p>
      {note && <p className='text-muted-foreground text-[0.7rem]'>{note}</p>}
    </div>
  );
}

function PlatformCard({
  account,
  summary,
  timeZone
}: {
  account: SocialAccount;
  summary: PlatformSummary;
  timeZone: string;
}) {
  const synced = account.lastSyncedAt
    ? new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        timeZone
      }).format(new Date(account.lastSyncedAt))
    : null;
  const change = summary.followerChange30;
  return (
    <SectionCard
      title={PLATFORM_LABEL[account.platform]}
      eyebrow={
        account.username
          ? account.platform === 'instagram'
            ? `@${account.username}`
            : account.username
          : undefined
      }
    >
      {account.syncOk === false && (
        <p className='bg-destructive/10 text-destructive mb-3 rounded-xl px-3 py-2 text-sm'>
          {account.syncMessage ?? 'The last update failed.'}
        </p>
      )}
      <div className='grid grid-cols-2 gap-2'>
        <Stat
          label='Followers'
          value={summary.followers?.toLocaleString('en-US') ?? '—'}
          note={change === null ? undefined : `${change >= 0 ? '+' : ''}${change} in 30 days`}
        />
        <Stat label='Posts this month' value={String(summary.postsLast30)} />
        <Stat
          label='Typical post'
          value={Math.round(summary.medianEngagement).toLocaleString('en-US')}
          note='likes, comments, saves & shares'
        />
        <Stat
          label='Engagement rate'
          value={
            summary.engagementRate === null ? '—' : `${(summary.engagementRate * 100).toFixed(1)}%`
          }
          note='per follower, typical post'
        />
      </div>
      {(summary.bestType || summary.bestWeekday) && (
        <p className='text-muted-foreground mt-3 text-sm'>
          {summary.bestType && (
            <>
              <strong className='text-foreground'>{MEDIA_LABEL[summary.bestType.type]}</strong> do
              best.{' '}
            </>
          )}
          {summary.bestWeekday && (
            <>
              <strong className='text-foreground'>{summary.bestWeekday}</strong> posts get the most
              love.
            </>
          )}
        </p>
      )}
      <h3 className='mt-4 text-sm font-medium'>Top posts this month</h3>
      {summary.topPosts.length === 0 ? (
        <EmptyNote>No posts in the last 30 days.</EmptyNote>
      ) : (
        <ol className='divide-border/60 mt-1 divide-y'>
          {summary.topPosts.map((p) => (
            <li key={p.id} className='flex items-center gap-3 py-2 text-sm'>
              <span className='min-w-0 flex-1 truncate'>
                {p.permalink ? (
                  <a
                    href={p.permalink}
                    target='_blank'
                    rel='noreferrer'
                    className='hover:text-rose hover:underline'
                  >
                    {captionPreview(p.caption)}
                  </a>
                ) : (
                  captionPreview(p.caption)
                )}
              </span>
              <span className='text-muted-foreground shrink-0 text-xs tabular-nums'>
                {MEDIA_LABEL[p.mediaType].replace(/s$/, '')} · {engagement(p)}
              </span>
            </li>
          ))}
        </ol>
      )}
      {synced && <p className='text-muted-foreground mt-3 text-[0.7rem]'>Updated {synced}</p>}
    </SectionCard>
  );
}

/** Instagram and Facebook numbers, or the way to connect them. */
export function SocialInsights({
  accounts,
  summaries,
  connectedVia,
  ready,
  demo,
  timeZone,
  tiktokConnected = false
}: {
  accounts: SocialAccount[];
  summaries: PlatformSummary[];
  /** The login the saved connection came from, if any. */
  connectedVia: 'instagram' | 'meta' | null;
  /** Which logins are set up in Vercel. */
  ready: { instagram: boolean; meta: boolean; paste: boolean; tiktok: boolean };
  /** True when TikTok is connected (it has its own connection). */
  tiktokConnected?: boolean;
  demo: boolean;
  timeZone: string;
}) {
  const connected = connectedVia !== null;
  const tiktokButton =
    !demo && ready.tiktok ? (
      tiktokConnected ? (
        <DisconnectTikTokButton />
      ) : (
        <ConnectButton via='tiktok' secondary />
      )
    ) : null;
  if (!connected && accounts.length === 0) {
    return (
      <SectionCard title='Your social numbers' eyebrow={`${linda.name} · ${linda.title}`}>
        <p className='text-muted-foreground text-sm leading-relaxed'>
          Connect Instagram and Facebook and {linda.name} reads your posts, reach and followers
          every day: what’s working, when to post, and how you’re growing. She only posts what you
          approve.
        </p>
        <div className='mt-4 flex flex-wrap items-center gap-2'>
          {ready.paste && <PasteInstagramToken />}
          {ready.instagram && <ConnectButton via='instagram' secondary={ready.paste} />}
          {ready.meta && <ConnectButton via='meta' secondary />}
          {tiktokButton}
          {!ready.instagram && !ready.meta && !ready.paste && (
            <p className='bg-blush/50 rounded-xl px-3 py-2.5 text-sm leading-relaxed'>
              First, a one-time setup with Meta (about 15 minutes). The steps are in{' '}
              <strong>docs/SETUP-IPAD.md</strong> under “Instagram &amp; Facebook”.
            </p>
          )}
        </div>
      </SectionCard>
    );
  }
  return (
    <div className='space-y-3'>
      <div className='flex flex-wrap items-center gap-2'>
        <Link
          href='/kouture/team/social_media_manager'
          className='text-rose mr-auto inline-flex items-center gap-1.5 text-sm hover:underline'
        >
          <Icons.chat className='size-4' aria-hidden />
          Ask {linda.name} about your numbers
        </Link>
        <SyncSocialButton demo={demo} />
        {!demo && connectedVia === 'meta' && <ConnectButton via='meta' reconnect />}
        {!demo && connectedVia === 'instagram' && ready.instagram && (
          <ConnectButton via='instagram' reconnect />
        )}
        {!demo && connected && <DisconnectMetaButton />}
        {tiktokButton}
      </div>
      {!demo && connectedVia === 'instagram' && ready.paste && <PasteInstagramToken compact />}
      <div className='grid gap-4 lg:grid-cols-2'>
        {accounts
          .toSorted((a, b) => b.platform.localeCompare(a.platform))
          .map((account) => {
            const summary = summaries.find((s) => s.platform === account.platform);
            return summary ? (
              <PlatformCard
                key={account.id}
                account={account}
                summary={summary}
                timeZone={timeZone}
              />
            ) : null;
          })}
      </div>
    </div>
  );
}
