import type { Metadata } from 'next';

import { Icons } from '@/components/icons';
import PageContainer from '@/components/layout/page-container';
import { EmptyNote } from '@/components/lux/empty-note';
import { SectionCard } from '@/components/lux/section-card';
import { isAppError } from '@/server/errors';
import { requireOwnerPage } from '@/server/session';

export const metadata: Metadata = { title: 'Backups' };

export default async function BackupsPage() {
  const { repos, profile } = await requireOwnerPage();
  // Until the storage update is run (or if storage hiccups) the page still
  // offers the download; only the weekly list is unavailable.
  const saved = await repos.backups.list().catch((error: unknown) => {
    if (!isAppError(error) || error.code !== 'INVALID') console.error('[backups list]', error);
    return null;
  });
  const when = (iso: string) =>
    iso
      ? new Intl.DateTimeFormat('en-US', {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          timeZone: profile.timezone
        }).format(new Date(iso))
      : '';
  const size = (bytes: number | null) =>
    bytes === null
      ? ''
      : bytes > 1_000_000
        ? `${(bytes / 1_000_000).toFixed(1)} MB`
        : `${Math.max(1, Math.round(bytes / 1000))} KB`;

  return (
    <PageContainer
      eyebrow='Your data'
      pageTitle='Backups'
      pageDescription='A full copy of everything in your app: clients, appointments, money, plans, journal and the team’s work. Keep one on your iPad, just in case.'
    >
      <div className='grid gap-5 lg:grid-cols-2'>
        <SectionCard title='Download a copy now' eyebrow='Keep it somewhere safe'>
          <p className='text-muted-foreground text-sm leading-relaxed'>
            Saves a file to your iPad or iPhone (Files → Downloads). Once a month is plenty. It’s
            private: don’t share it, since it holds your clients’ details.
          </p>
          <a
            href='/api/backup'
            download
            className='bg-primary text-primary-foreground hover:bg-primary/90 mt-4 inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-medium'
          >
            <Icons.download className='size-4' aria-hidden />
            Download backup
          </a>
        </SectionCard>

        <SectionCard title='Weekly backups' eyebrow='Automatic'>
          <p className='text-muted-foreground text-sm leading-relaxed'>
            The app saves a copy every week, privately in your Supabase, and keeps the last eight.
            Social connections aren’t included; you’d just reconnect them.
          </p>
          {saved === null ? (
            <p className='bg-blush/50 mt-3 rounded-xl px-3 py-2.5 text-sm'>
              Turn this on by running the latest <strong>supabase/update.sql</strong> once.
            </p>
          ) : saved.length === 0 ? (
            <EmptyNote>The first one is saved the next time your team runs.</EmptyNote>
          ) : (
            <ul className='divide-border/60 mt-2 divide-y'>
              {saved.map((b) => (
                <li key={b.name} className='flex items-center gap-3 py-2.5 text-sm'>
                  <span className='min-w-0 flex-1'>{when(b.createdAt) || b.name}</span>
                  <span className='text-muted-foreground text-xs tabular-nums'>
                    {size(b.bytes)}
                  </span>
                  <a
                    href={`/api/backup?name=${encodeURIComponent(b.name)}`}
                    download
                    className='text-rose text-sm hover:underline'
                  >
                    Download
                  </a>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>
      <p className='text-muted-foreground mt-6 text-xs leading-relaxed'>
        To restore from a backup, keep the file and ask Claude to help: it can load it back into a
        new or repaired database.
      </p>
    </PageContainer>
  );
}
