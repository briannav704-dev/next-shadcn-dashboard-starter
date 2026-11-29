'use client';

import { useRef, useTransition } from 'react';
import { toast } from 'sonner';

import { Icons } from '@/components/icons';
import { Button } from '@/components/ui/button';

import { MAX_VIDEO_BYTES, prepareImage } from '../lib/prepare-media';
import {
  attachMediaAction,
  postNowAction,
  prepareMediaUploadAction,
  removeMediaAction,
  writeCaptionAction
} from '../server/post-actions';

export type PostToolsItem = {
  id: string;
  channel: string;
  status: string;
  caption: string | null;
  mediaKind: 'image' | 'video' | null;
  publishedAt: string | null;
  postUrl: string | null;
};

/** Photo/video, Linda's caption and "Post now" for one planned Instagram post. */
export function PostTools({
  item,
  aiOn,
  instagramReady
}: {
  item: PostToolsItem;
  aiOn: boolean;
  instagramReady: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, startTransition] = useTransition();

  if (item.channel !== 'instagram') return null;
  // Marked published by hand: it went out outside the app.
  if (item.status === 'published' && !item.publishedAt) return null;
  if (item.publishedAt) {
    return item.postUrl ? (
      <a
        href={item.postUrl}
        target='_blank'
        rel='noreferrer'
        className='text-rose mt-2 inline-flex items-center gap-1 text-xs hover:underline'
      >
        <Icons.externalLink className='size-3.5' aria-hidden />
        View on Instagram
      </a>
    ) : (
      <p className='text-muted-foreground mt-2 text-xs'>Posted from the app</p>
    );
  }

  function upload(file: File) {
    startTransition(async () => {
      try {
        const video = file.type.startsWith('video/');
        if (video && file.size > MAX_VIDEO_BYTES) {
          toast.error('That video is over 50 MB. Trim it or save it smaller first.');
          return;
        }
        if (video && !['video/mp4', 'video/quicktime'].includes(file.type)) {
          toast.error('Videos must be MP4 or MOV.');
          return;
        }
        const body = video ? file : await prepareImage(file);
        const kind = video ? 'video' : 'image';
        const ext = video ? (file.type === 'video/mp4' ? 'mp4' : 'mov') : 'jpg';
        const prepared = await prepareMediaUploadAction({ itemId: item.id, kind, ext });
        if (!prepared.ok) return void toast.error(prepared.error);
        if (prepared.data.uploadUrl) {
          const response = await fetch(prepared.data.uploadUrl, {
            method: 'PUT',
            headers: { 'content-type': video ? file.type : 'image/jpeg' },
            body
          });
          if (!response.ok) return void toast.error('The upload didn’t finish. Try again.');
        }
        const attached = await attachMediaAction({
          itemId: item.id,
          path: prepared.data.path,
          kind
        });
        if (!attached.ok) return void toast.error(attached.error);
        toast.success(video ? 'Video added' : 'Photo added');
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Couldn’t add that file.');
      } finally {
        if (fileRef.current) fileRef.current.value = '';
      }
    });
  }

  const canPost = instagramReady && item.mediaKind && item.caption?.trim();

  return (
    <div className='mt-2 flex flex-wrap items-center gap-1.5'>
      <input
        ref={fileRef}
        type='file'
        accept='image/*,video/mp4,video/quicktime'
        className='hidden'
        aria-label='Choose a photo or video'
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) upload(file);
        }}
      />
      {item.mediaKind ? (
        <span className='bg-blush/60 text-rose inline-flex items-center gap-1 rounded-full py-0.5 pr-1 pl-2 text-[0.7rem]'>
          {item.mediaKind === 'video' ? 'Video' : 'Photo'} ✓
          <button
            type='button'
            className='hover:bg-blush grid size-4 place-items-center rounded-full'
            aria-label='Remove the photo or video'
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                const result = await removeMediaAction({ itemId: item.id });
                if (!result.ok) toast.error(result.error);
              })
            }
          >
            <Icons.close className='size-3' aria-hidden />
          </button>
        </span>
      ) : (
        <Button
          variant='outline'
          size='xs'
          className='rounded-full'
          disabled={pending}
          onClick={() => fileRef.current?.click()}
        >
          {pending ? <Icons.spinner className='size-3 animate-spin' /> : null}
          Add photo/video
        </Button>
      )}
      {aiOn && (
        <Button
          variant='ghost'
          size='xs'
          className='rounded-full'
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              const result = await writeCaptionAction({ itemId: item.id });
              if (result.ok) toast.success('Linda wrote the caption. Tap ⋯ → Edit to tweak it.');
              else toast.error(result.error);
            })
          }
        >
          <Icons.sparkles className='size-3' aria-hidden />
          {item.caption ? 'Rewrite caption' : 'Write caption'}
        </Button>
      )}
      {canPost && (
        <Button
          size='xs'
          className='rounded-full'
          disabled={pending}
          onClick={() => {
            if (!window.confirm('Post this to Instagram now?')) return;
            startTransition(async () => {
              const result = await postNowAction({ itemId: item.id });
              if (!result.ok) return void toast.error(result.error);
              toast.success(
                result.data.demo ? 'Sample mode: marked as posted.' : 'Posted to Instagram 🎉'
              );
            });
          }}
        >
          <Icons.send className='size-3' aria-hidden />
          Post now
        </Button>
      )}
    </div>
  );
}
