'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useTransition } from 'react';
import { toast } from 'sonner';

import { Icons } from '@/components/icons';
import { Button } from '@/components/ui/button';

import { disconnectSocialAction, syncSocialAction } from '../server/actions';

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
  via: 'instagram' | 'meta';
  reconnect?: boolean;
  secondary?: boolean;
}) {
  const label = reconnect
    ? 'Reconnect'
    : via === 'instagram'
      ? 'Connect Instagram'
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
