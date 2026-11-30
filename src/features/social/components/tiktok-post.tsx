'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';

import { Icons } from '@/components/icons';
import { Button } from '@/components/ui/button';

import type { CreatorInfo } from '../server/tiktok';
import { postToTikTokAction, tiktokCreatorAction } from '../server/tiktok-actions';

const PRIVACY_LABEL: Record<string, string> = {
  PUBLIC_TO_EVERYONE: 'Everyone',
  MUTUAL_FOLLOW_FRIENDS: 'Friends',
  FOLLOWER_OF_CREATOR: 'Followers',
  SELF_ONLY: 'Only me'
};

/**
 * TikTok's posting rules for apps: show the account, let her choose who can see
 * it (nothing preselected), keep interactions off until she turns them on, and
 * say what she agrees to by posting.
 */
export function TikTokPost({ itemId }: { itemId: string }) {
  const [creator, setCreator] = useState<CreatorInfo | null>(null);
  const [privacy, setPrivacy] = useState('');
  const [comments, setComments] = useState(false);
  const [duet, setDuet] = useState(false);
  const [stitch, setStitch] = useState(false);
  const [ownBrand, setOwnBrand] = useState(false);
  const [pending, startTransition] = useTransition();

  if (!creator) {
    return (
      <Button
        size='xs'
        className='rounded-full'
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const result = await tiktokCreatorAction();
            if (result.ok) setCreator(result.data);
            else toast.error(result.error);
          })
        }
      >
        {pending ? (
          <Icons.spinner className='size-3 animate-spin' />
        ) : (
          <Icons.send className='size-3' />
        )}
        Post to TikTok
      </Button>
    );
  }

  const toggle = (
    label: string,
    checked: boolean,
    set: (v: boolean) => void,
    disabled: boolean
  ) => (
    <label className='flex items-center gap-2 text-xs'>
      <input
        type='checkbox'
        checked={checked && !disabled}
        disabled={disabled}
        onChange={(e) => set(e.target.checked)}
        className='accent-rose size-4'
      />
      <span className={disabled ? 'text-muted-foreground' : ''}>
        {label}
        {disabled ? ' (off in your TikTok settings)' : ''}
      </span>
    </label>
  );

  return (
    <div className='bg-muted/40 mt-2 w-full space-y-2 rounded-xl p-3'>
      <p className='text-xs'>
        Posting to <strong>{creator.nickname}</strong>
        {creator.username ? ` (@${creator.username})` : ''}
      </p>
      <label className='block text-xs font-medium' htmlFor={`privacy-${itemId}`}>
        Who can see this video
      </label>
      <select
        id={`privacy-${itemId}`}
        value={privacy}
        onChange={(e) => setPrivacy(e.target.value)}
        className='border-input bg-card h-9 w-full rounded-lg border px-2 text-base md:text-xs'
      >
        <option value='' disabled>
          Choose…
        </option>
        {creator.privacyOptions.map((o) => (
          <option key={o} value={o}>
            {PRIVACY_LABEL[o] ?? o}
          </option>
        ))}
      </select>
      <div className='space-y-1'>
        {toggle('Allow comments', comments, setComments, creator.commentDisabled)}
        {toggle('Allow Duet', duet, setDuet, creator.duetDisabled)}
        {toggle('Allow Stitch', stitch, setStitch, creator.stitchDisabled)}
        {toggle('This promotes my own business', ownBrand, setOwnBrand, false)}
      </div>
      {ownBrand && (
        <p className='text-muted-foreground text-[0.7rem]'>
          TikTok will label it “Promotional content”.
        </p>
      )}
      <p className='text-muted-foreground text-[0.7rem]'>
        By posting, you agree to TikTok’s{' '}
        <a
          href='https://www.tiktok.com/legal/page/global/music-usage-confirmation/en'
          target='_blank'
          rel='noreferrer'
          className='underline'
        >
          Music Usage Confirmation
        </a>
        . It can take a few minutes to appear on your profile.
      </p>
      <div className='flex gap-2'>
        <Button
          size='xs'
          className='rounded-full'
          disabled={pending || !privacy}
          onClick={() =>
            startTransition(async () => {
              const result = await postToTikTokAction({
                itemId,
                privacyLevel: privacy,
                allowComments: comments,
                allowDuet: duet,
                allowStitch: stitch,
                ownBrand
              });
              if (!result.ok) return void toast.error(result.error);
              toast.success(
                result.data.demo
                  ? 'Sample mode: marked as posted.'
                  : 'Sent to TikTok. It will show on your profile in a few minutes.'
              );
              setCreator(null);
            })
          }
        >
          {pending ? <Icons.spinner className='size-3 animate-spin' /> : null}
          Post
        </Button>
        <Button
          variant='ghost'
          size='xs'
          className='rounded-full'
          disabled={pending}
          onClick={() => setCreator(null)}
        >
          Cancel
        </Button>
      </div>
    </div>
  );
}
