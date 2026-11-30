'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { toast } from 'sonner';

import { Icons } from '@/components/icons';
import { Button } from '@/components/ui/button';

import { disconnectTikTokAction } from '../server/tiktok-actions';
import {
  disconnectSocialAction,
  saveInstagramTokenAction,
  syncSocialAction
} from '../server/actions';

const STATUS_MESSAGE: Record<string, { ok: boolean; text: string }> = {
  connected: {
    ok: true,
    text: 'Connected. Linda is reading your numbers.'
  },
  partial: {
    ok: false,
    text: 'Connected, but one account didn’t load. Details are on the account card.'
  },
  cancelled: { ok: false, text: 'Connection cancelled. Nothing was changed.' },
  expired: { ok: false, text: 'That took too long. Tap Connect to try again.' },
  no_page: {
    ok: false,
    text: 'No Facebook Page came through. Use “Connect Instagram” instead; it doesn’t need a Page.'
  },
  failed: { ok: false, text: 'Couldn’t finish connecting. Try again, or check the setup steps.' },
  not_set_up: { ok: false, text: 'That connection isn’t set up in Vercel yet.' }
};

/** Shows the outcome of the Facebook login once, then tidies the address bar. */
export function ConnectStatusToast({ status }: { status: string | null }) {
  const router = useRouter();
  useEffect(() => {
    const message = status ? STATUS_MESSAGE[status] : undefined;
    if (!message) return;
    if (message.ok) toast.success(message.text);
    else toast.error(message.text);
    router.replace('/kouture/social', { scroll: false });
  }, [status, router]);
  return null;
}

/** A full-page GET: the route redirects to Instagram or Facebook, which client navigation can't follow. */
export function ConnectButton({
  via,
  reconnect = false,
  secondary = false
}: {
  via: 'instagram' | 'meta' | 'tiktok';
  reconnect?: boolean;
  secondary?: boolean;
}) {
  const label = reconnect
    ? 'Reconnect'
    : via === 'instagram'
      ? 'Connect Instagram'
      : via === 'tiktok'
        ? 'Connect TikTok'
        : 'Connect with a Facebook Page';
  return (
    <form action={`/api/social/${via}/start`} method='get'>
      <Button
        type='submit'
        size={reconnect || secondary ? 'sm' : 'lg'}
        variant={reconnect || secondary ? 'outline' : 'default'}
        className='rounded-full'
      >
        <Icons.social className='size-4' aria-hidden />
        {label}
      </Button>
    </form>
  );
}

export function SyncSocialButton({ demo }: { demo: boolean }) {
  const [pending, startTransition] = useTransition();
  return (
    <Button
      variant='outline'
      size='sm'
      className='rounded-full'
      disabled={pending || demo}
      onClick={() =>
        startTransition(async () => {
          const result = await syncSocialAction();
          if (!result.ok) return void toast.error(result.error);
          if (result.data.status === 'synced') {
            if (result.data.problems.length) toast.error(result.data.problems[0]);
            else toast.success(`Updated ${result.data.posts} posts`);
          }
        })
      }
    >
      {pending ? <Icons.spinner className='size-4 animate-spin' /> : null}
      Update now
    </Button>
  );
}

export function DisconnectMetaButton() {
  const [pending, startTransition] = useTransition();
  return (
    <Button
      variant='ghost'
      size='sm'
      className='text-muted-foreground rounded-full'
      disabled={pending}
      onClick={() => {
        if (!window.confirm('Disconnect Instagram and Facebook? Past numbers stay in the app.'))
          return;
        startTransition(async () => {
          const result = await disconnectSocialAction();
          if (result.ok) toast.success('Disconnected');
          else toast.error(result.error);
        });
      }}
    >
      Disconnect
    </Button>
  );
}

/** For an Instagram token copied from the Meta dashboard's "Generate token". */
export function PasteInstagramToken({ compact = false }: { compact?: boolean }) {
  const [token, setToken] = useState('');
  const [accountId, setAccountId] = useState('');
  // Facebook system-user tokens need the Instagram account to read.
  const needsId = token.trim().startsWith('EAA');
  const [open, setOpen] = useState(!compact);
  const [pending, startTransition] = useTransition();
  if (!open) {
    return (
      <Button variant='ghost' size='sm' className='rounded-full' onClick={() => setOpen(true)}>
        Paste a new Instagram token
      </Button>
    );
  }
  return (
    <form
      className='w-full space-y-2'
      onSubmit={(e) => {
        e.preventDefault();
        startTransition(async () => {
          const result = await saveInstagramTokenAction({
            token,
            instagramAccountId: needsId ? accountId : undefined
          });
          if (!result.ok) return void toast.error(result.error);
          setToken('');
          setAccountId('');
          if (result.data.status === 'synced' && result.data.problems.length) {
            toast.error(result.data.problems[0]);
          } else {
            toast.success('Instagram connected. Linda is reading your numbers.');
          }
        });
      }}
    >
      <label htmlFor='ig-token' className='text-sm font-medium'>
        Instagram token
      </label>
      <p className='text-muted-foreground text-xs leading-relaxed'>
        In your Meta app: Instagram → API setup → Generate access tokens →{' '}
        <strong>Generate token</strong>, then copy it here. It’s stored encrypted; don’t share it
        anywhere else.
      </p>
      <div className='flex items-end gap-2'>
        <input
          id='ig-token'
          type='password'
          autoComplete='off'
          spellCheck={false}
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder='Paste token'
          className='border-input bg-card focus-visible:border-ring focus-visible:ring-ring/40 h-11 min-w-0 flex-1 rounded-xl border px-3 text-base outline-none focus-visible:ring-3 md:text-sm'
        />
        <Button
          type='submit'
          className='h-11 rounded-full'
          disabled={pending || token.trim().length < 20 || (needsId && !accountId.trim())}
        >
          {pending ? <Icons.spinner className='size-4 animate-spin' /> : null}
          Connect
        </Button>
      </div>
      {needsId && (
        <div className='space-y-1'>
          <label htmlFor='ig-account-id' className='text-sm font-medium'>
            Instagram account ID
          </label>
          <input
            id='ig-account-id'
            inputMode='numeric'
            autoComplete='off'
            value={accountId}
            onChange={(e) => setAccountId(e.target.value.replace(/\D/g, ''))}
            placeholder='The number under your username, e.g. 1784…'
            className='border-input bg-card focus-visible:border-ring focus-visible:ring-ring/40 h-11 w-full rounded-xl border px-3 text-base outline-none focus-visible:ring-3 md:text-sm'
          />
        </div>
      )}
    </form>
  );
}

export function DisconnectTikTokButton() {
  const [pending, startTransition] = useTransition();
  return (
    <Button
      variant='ghost'
      size='sm'
      className='text-muted-foreground rounded-full'
      disabled={pending}
      onClick={() => {
        if (!window.confirm('Disconnect TikTok? Past numbers stay in the app.')) return;
        startTransition(async () => {
          const result = await disconnectTikTokAction();
          if (result.ok) toast.success('TikTok disconnected');
          else toast.error(result.error);
        });
      }}
    >
      Disconnect TikTok
    </Button>
  );
}
