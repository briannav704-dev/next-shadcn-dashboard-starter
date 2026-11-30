import type { Metadata } from 'next';

import { AddButton, RowActions } from '@/components/entity/entity-controls';
import PageContainer from '@/components/layout/page-container';
import { ChannelDot } from '@/features/kouture/components/marketing-chip';
import {
  FORMS,
  MARKETING_CHANNEL_LABEL,
  MARKETING_KIND_LABEL,
  MARKETING_STATUS_LABEL,
  SOCIAL_CHANNELS
} from '@/features/kouture/forms';
import { PlanWeekButton } from '@/features/social/components/plan-week-button';
import { PostTools } from '@/features/social/components/post-tools';
import { ConnectStatusToast } from '@/features/social/components/social-controls';
import { SocialInsights } from '@/features/social/components/social-insights';
import { captionPreview, summarize } from '@/features/social/lib/stats';
import { CommentsInbox } from '@/features/social/components/comments-inbox';
import { SectionCard } from '@/components/lux/section-card';
import {
  canPasteInstagramToken,
  instagramApp,
  metaApp,
  tiktokApp
} from '@/features/social/server/sync';
import { addDays, relativeDayLabel, todayKey } from '@/lib/dates';
import { cn } from '@/lib/utils';
import { MARKETING_STATUSES } from '@/server/entities/definitions';
import { aiEnabled } from '@/server/ai';
import { requestNow, requireOwnerPage } from '@/server/session';

export const metadata: Metadata = { title: 'Social planner' };
// Posting a video waits for Instagram to process it.
export const maxDuration = 60;

const NEXT: Partial<
  Record<(typeof MARKETING_STATUSES)[number], (typeof MARKETING_STATUSES)[number]>
> = {
  idea: 'drafting',
  drafting: 'ready',
  ready: 'scheduled',
  scheduled: 'published'
};

const socialFields = FORMS.marketing.map((f) =>
  f.name === 'channel'
    ? {
        ...f,
        options: f.options?.filter((o) => (SOCIAL_CHANNELS as readonly string[]).includes(o.value))
      }
    : f
);

type PageProps = { searchParams: Promise<{ social?: string }> };

export default async function SocialPage({ searchParams }: PageProps) {
  const { repos, profile, mode } = await requireOwnerPage();
  const { social: connectStatus } = await searchParams;
  const today = todayKey(profile.timezone);
  const now = requestNow();
  const [all, accounts, socialPosts, followers, tokens, schedules, slides, openComments] =
    await Promise.all([
      repos.entities('kouture.marketing_items').list({ order: [{ field: 'scheduledOn' }] }),
      // Before the database update these tables don't exist; the planner still works.
      repos
        .entities('kouture.social_accounts')
        .list()
        .catch(() => []),
      repos
        .entities('kouture.social_posts')
        .list({ order: [{ field: 'postedAt', ascending: false }], limit: 120 })
        .catch(() => []),
      repos
        .entities('kouture.social_followers')
        .list({ range: { field: 'day', gte: addDays(today, -120) } })
        .catch(() => []),
      repos
        .entities('kouture.social_tokens')
        .list()
        .catch(() => []),
      repos
        .entities('kouture.scheduled_posts')
        .list()
        .catch(() => []),
      repos
        .entities('kouture.post_media')
        .list()
        .catch(() => []),
      repos
        .entities('kouture.social_comments')
        .list({ order: [{ field: 'commentedAt', ascending: false }], limit: 100 })
        .then((list) => list.filter((c) => c.status === 'new' || c.status === 'drafted'))
        .catch(() => null)
    ]);
  const captionByPost = new Map(socialPosts.map((p) => [p.externalId, p.caption]));
  const extraSlides = new Map<string, number>();
  for (const s of slides) extraSlides.set(s.itemId, (extraSlides.get(s.itemId) ?? 0) + 1);
  const scheduleFor = new Map(schedules.map((p) => [p.itemId, p]));
  const instagramReady = mode === 'demo' || tokens.some((t) => t.instagramId);
  const aiOn = aiEnabled();
  const summaries = accounts.map((account) =>
    summarize({ account, posts: socialPosts, followers, now, timeZone: profile.timezone })
  );
  const posts = all.filter(
    (i) =>
      (SOCIAL_CHANNELS as readonly string[]).includes(i.channel) &&
      (i.status !== 'published' || (i.scheduledOn ?? '') >= today.slice(0, 8))
  );

  return (
    <PageContainer
      eyebrow='Kouture · Growth'
      pageTitle='Social planner'
      pageDescription='How your posts are doing, and every post from idea to published.'
      pageHeaderAction={
        <div className='flex flex-wrap gap-2'>
          {aiOn && <PlanWeekButton />}
          <AddButton
            entity='kouture.marketing_items'
            label='New post'
            title='New post'
            fields={socialFields}
            initial={{ channel: 'instagram', kind: 'post', status: 'idea' }}
          />
        </div>
      }
    >
      <ConnectStatusToast status={connectStatus ?? null} />
      <div className='mb-6'>
        <SocialInsights
          accounts={accounts}
          summaries={summaries}
          connectedVia={
            tokens.some((t) => t.platform === 'instagram')
              ? 'instagram'
              : tokens.some((t) => t.platform === 'meta')
                ? 'meta'
                : null
          }
          ready={{
            instagram: instagramApp() !== null,
            meta: metaApp() !== null,
            paste: canPasteInstagramToken(),
            tiktok: tiktokApp() !== null
          }}
          tiktokConnected={tokens.some((t) => t.platform === 'tiktok')}
          demo={mode === 'demo'}
          timeZone={profile.timezone}
        />
      </div>
      {openComments !== null && (tokens.length > 0 || mode === 'demo') && (
        <div id='comments' className='mb-6 scroll-mt-20'>
          <SectionCard title='Comments' eyebrow={`${openComments.length} waiting for a reply`}>
            <CommentsInbox
              aiOn={aiOn}
              timeZone={profile.timezone}
              comments={openComments.map((c) => ({
                id: c.id,
                username: c.username,
                body: c.body,
                commentedAt: c.commentedAt,
                status: c.status as 'new' | 'drafted',
                draft: c.draft,
                postLabel: captionPreview(captionByPost.get(c.postExternalId) ?? null, 6)
              }))}
            />
          </SectionCard>
        </div>
      )}
      <h2 className='font-display mb-3 text-xl font-medium'>Post planner</h2>
      <div className='-mx-4 flex snap-x gap-4 overflow-x-auto px-4 pb-2 md:mx-0 md:grid md:grid-cols-5 md:overflow-visible md:px-0'>
        {MARKETING_STATUSES.map((status) => {
          const column = posts.filter((p) => p.status === status);
          return (
            <section
              key={status}
              aria-label={MARKETING_STATUS_LABEL[status]}
              className='bg-muted/40 w-64 shrink-0 snap-start rounded-2xl p-3 md:w-auto'
            >
              <h2 className='mb-3 flex items-center justify-between px-1 text-sm font-medium'>
                {MARKETING_STATUS_LABEL[status]}
                <span className='text-muted-foreground text-xs tabular-nums'>{column.length}</span>
              </h2>
              <ul className='space-y-2.5'>
                {column.map((post) => {
                  const next = NEXT[post.status];
                  return (
                    <li key={post.id} className='lux-card p-3'>
                      <div className='flex items-start gap-2'>
                        <p
                          className={cn(
                            'min-w-0 flex-1 text-sm leading-snug',
                            post.status === 'published' && 'text-muted-foreground'
                          )}
                        >
                          {post.title}
                        </p>
                        <RowActions
                          entity='kouture.marketing_items'
                          id={post.id}
                          label={post.title}
                          fields={socialFields}
                          values={post}
                          extra={
                            next
                              ? [
                                  {
                                    label: `Move to ${MARKETING_STATUS_LABEL[next]}`,
                                    icon: 'arrowRight',
                                    patch: { status: next }
                                  }
                                ]
                              : []
                          }
                        />
                      </div>
                      <p className='text-muted-foreground mt-2 flex items-center gap-1.5 text-xs'>
                        <ChannelDot channel={post.channel} />
                        {MARKETING_CHANNEL_LABEL[post.channel]} · {MARKETING_KIND_LABEL[post.kind]}
                      </p>
                      {post.scheduledOn && (
                        <p
                          className={cn(
                            'mt-1 text-xs',
                            post.scheduledOn < today && post.status !== 'published'
                              ? 'text-destructive'
                              : 'text-gold-ink'
                          )}
                        >
                          {relativeDayLabel(post.scheduledOn, today)}
                        </p>
                      )}
                      {post.caption && (
                        <p className='text-muted-foreground mt-2 line-clamp-3 text-xs'>
                          {post.caption}
                        </p>
                      )}
                      <PostTools
                        item={{
                          ...post,
                          slideCount: post.mediaKind ? 1 + (extraSlides.get(post.id) ?? 0) : 0
                        }}
                        aiOn={aiOn}
                        instagramReady={instagramReady}
                        tiktokReady={mode === 'demo' || tokens.some((t) => t.platform === 'tiktok')}
                        schedule={scheduleFor.get(post.id) ?? null}
                      />
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </PageContainer>
  );
}
