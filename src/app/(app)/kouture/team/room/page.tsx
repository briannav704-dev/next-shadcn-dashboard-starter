import type { Metadata } from 'next';
import Link from 'next/link';

import { Icons } from '@/components/icons';
import PageContainer from '@/components/layout/page-container';
import { SectionCard } from '@/components/lux/section-card';
import { TeamRoom } from '@/features/team/components/team-room';
import { TeamUpdateNeeded } from '@/features/team/components/update-needed';
import { aiEnabled } from '@/server/ai';
import { isAppError } from '@/server/errors';
import { requireOwnerPage } from '@/server/session';

export const metadata: Metadata = { title: 'Team room' };

export default async function TeamRoomPage() {
  const { repos, profile } = await requireOwnerPage();
  const aiOn = aiEnabled();
  const messages = await repos.team
    .listMessages({ thread: 'room', limit: 80 })
    .catch((error: unknown) => {
      if (isAppError(error) && error.code === 'INVALID') return null;
      throw error;
    });
  if (!messages) return <TeamUpdateNeeded />;

  return (
    <PageContainer
      eyebrow='Kouture · AI management team'
      pageTitle='Team room'
      pageDescription='Bring a question to the whole team. The people it concerns talk it through, and Valentina closes with a plan. Anything outward still needs your yes.'
      pageHeaderAction={
        <Link
          href='/kouture/team'
          className='text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm'
        >
          <Icons.chevronLeft className='size-4' />
          The team
        </Link>
      }
    >
      <div className='mx-auto w-full max-w-3xl'>
        <SectionCard title='The meeting' eyebrow={aiOn ? 'AI brain on' : 'AI brain off'}>
          {!aiOn && (
            <p className='bg-blush/50 mb-3 rounded-xl px-3 py-2.5 text-sm leading-relaxed'>
              The team room needs the AI brain. Add your Claude API key in Vercel to switch it on;
              the steps are in <strong>docs/SETUP-IPAD.md</strong> under “AI brain”.
            </p>
          )}
          <TeamRoom messages={messages.toReversed()} timeZone={profile.timezone} aiOn={aiOn} />
        </SectionCard>
      </div>
    </PageContainer>
  );
}
