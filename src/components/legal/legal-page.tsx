import Link from 'next/link';
import type * as React from 'react';

import { Monogram } from '@/components/brand/monogram';
import { BUSINESS } from '@/config/business';

/** Public, sign-in-free page shell for the privacy policy and terms. */
export function LegalPage({
  title,
  updated,
  children
}: {
  title: string;
  updated: string;
  children: React.ReactNode;
}) {
  return (
    <main className='hero-wash min-h-dvh px-4 py-10'>
      <article className='lux-card mx-auto w-full max-w-2xl p-6 sm:p-10'>
        <header className='flex items-center gap-3'>
          <Monogram className='size-10' />
          <div>
            <p className='text-gold-ink text-[0.65rem] font-medium tracking-[0.25em] uppercase'>
              {BUSINESS.name} · Kouture Life OS
            </p>
            <h1 className='font-display text-3xl font-medium'>{title}</h1>
          </div>
        </header>
        <p className='text-muted-foreground mt-2 text-xs'>Last updated {updated}</p>
        <div className='mt-6 space-y-4 text-sm leading-relaxed [&_h2]:font-display [&_h2]:mt-6 [&_h2]:text-lg [&_h2]:font-medium [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5'>
          {children}
        </div>
        <footer className='text-muted-foreground mt-8 flex gap-4 text-xs'>
          <Link href='/privacy' className='hover:underline'>
            Privacy
          </Link>
          <Link href='/terms' className='hover:underline'>
            Terms
          </Link>
        </footer>
      </article>
    </main>
  );
}
