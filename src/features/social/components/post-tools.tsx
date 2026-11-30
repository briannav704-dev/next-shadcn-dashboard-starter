'use client';

import { useRef, useState, useTransition } from 'react';
import { toast } from 'sonner';

import { Icons } from '@/components/icons';
import { Button } from '@/components/ui/button';

import { MAX_VIDEO_BYTES, prepareImage } from '../lib/prepare-media';
import { TikTokPost } from './tiktok-post';
import {
  attachMediaAction,
  cancelScheduleAction,
  postNowAction,
  schedulePostAction,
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
  /** Photos and videos attached, cover included. */
  slideCount?: number;
  scheduledOn?: string | null;
  notes?: string | null;
};

const MAX_SLIDES = 10;

export type PostSchedule = {
  publishAt: string;
  status: 'pending' | 'publishing' | 'done' | 'failed' | 'cancelled';
  lastError: string | null;
};

/** `yyyy-MM-ddTHH:mm` in the browser's time zone, for a datetime-local input. */
function localInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** The planned day at Linda's suggested time ("Post at 19:00" in the notes), else tomorrow 6 PM. */
function defaultTime(item: { scheduledOn?: string | null; notes?: string | null }): string {
  const time = item.notes?.match(/Post at ([01]\d|2[0-3]):([0-5]\d)/);
  const d = new Date();
  if (item.scheduledOn && item.scheduledOn > localInputValue(d).slice(0, 10)) {
    const [y, m, day] = item.scheduledOn.split('-').map(Number);
    d.setFullYear(y, m - 1, day);
  } else {
    d.setDate(d.getDate() + 1);
  }
  d.setHours(time ? Number(time[1]) : 18, time ? Number(time[2]) : 0, 0, 0);
  return localInputValue(d);
}

/** Photo/video, Linda's caption and "Post now" for one planned Instagram post. */
export function PostTools({
  item,
  aiOn,
  instagramReady,
  tiktokReady = false,
  schedule = null
}: {
  item: PostToolsItem;
  aiOn: boolean;
  instagramReady: boolean;
  tiktokReady?: boolean;
  schedule?: PostSchedule | null;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const slideCount = item.slideCount ?? (item.mediaKind ? 1 : 0);
  const [pending, startTransition] = useTransition();
  const [picking, setPicking] = useState(false);
  const [when, setWhen] = useState(() => defaultTime(item));

  const isTikTok = item.channel === 'tiktok';
  if (item.channel !== 'instagram' && !isTikTok) return null;
  // Marked published by hand: it went out outside the app.
  if (item.status === 'published' && !item.publishedAt) return null;
  if (item.publishedAt) {
    if (isTikTok) return <p className='text-muted-foreground mt-2 text-xs'>Posted to TikTok</p>;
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

  /** Uploads one file and attaches it; returns an error message, or null when it worked. */
  async function uploadOne(file: File): Promise<string | null> {
    const video = file.type.startsWith('video/');
    if (video && file.size > MAX_VIDEO_BYTES) return `${file.name} is over 50 MB. Trim it first.`;
    if (video && !['video/mp4', 'video/quicktime'].includes(file.type)) {
      return 'Videos must be MP4 or MOV.';
    }
    const body = video ? file : await prepareImage(file);
    const kind = video ? 'video' : 'image';
    const ext = video ? (file.type === 'video/mp4' ? 'mp4' : 'mov') : 'jpg';
    const prepared = await prepareMediaUploadAction({ itemId: item.id, kind, ext });
    if (!prepared.ok) return prepared.error;
    if (prepared.data.uploadUrl) {
      const response = await fetch(prepared.data.uploadUrl, {
        method: 'PUT',
        headers: { 'content-type': video ? file.type : 'image/jpeg' },
        body
      });
      if (!response.ok) return 'The upload didn’t finish. Try again.';
    }
    const attached = await attachMediaAction({ itemId: item.id, path: prepared.data.path, kind });
    return attached.ok ? null : attached.error;
  }

  // Several files at once make a carousel, in the order picked.
  function upload(files: File[]) {
    if (isTikTok && files.some((f) => !f.type.startsWith('video/'))) {
      toast.error('TikTok posts need a video.');
      return;
    }
    const room = (isTikTok ? 1 : MAX_SLIDES) - slideCount;
    const batch = files.slice(0, room);
    if (files.length > room)
      toast.error(`A post holds up to ${MAX_SLIDES}; adding the first ${room}.`);
    startTransition(async () => {
      let added = 0;
      try {
        for (const file of batch) {
          const problem = await uploadOne(file);
          if (problem) {
            toast.error(problem);
            break;
          }
          added++;
        }
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Couldn’t add that file.');
      } finally {
        if (fileRef.current) fileRef.current.value = '';
      }
      if (added > 0) toast.success(added === 1 ? 'Added' : `Added ${added}`);
    });
  }

  const canPost = !isTikTok && instagramReady && item.mediaKind && item.caption?.trim();
  // TikTok takes one video per post.
  const maxFiles = isTikTok ? 1 : MAX_SLIDES;
  const queued = schedule && (schedule.status === 'pending' || schedule.status === 'publishing');
  const whenLabel = (iso: string) =>
    new Intl.DateTimeFormat('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    }).format(new Date(iso));

  function saveSchedule() {
    startTransition(async () => {
      const result = await schedulePostAction({
        itemId: item.id,
        publishAt: new Date(when).toISOString()
      });
      if (!result.ok) return void toast.error(result.error);
      setPicking(false);
      if (result.data.timerRunning)
        toast.success(`Scheduled for ${whenLabel(result.data.publishAt)}`);
      else
        toast.error(
          'Saved, but the database timer is off. Run the latest update.sql in Supabase to turn it on.'
        );
    });
  }

  return (
    <div className='mt-2 flex flex-wrap items-center gap-1.5'>
      <input
        ref={fileRef}
        type='file'
        accept={isTikTok ? 'video/mp4,video/quicktime' : 'image/*,video/mp4,video/quicktime'}
        className='hidden'
        aria-label={isTikTok ? 'Choose a video' : 'Choose a photo or video'}
        multiple={!isTikTok}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length) upload(files);
        }}
      />
      {item.mediaKind ? (
        <span className='bg-blush/60 text-rose inline-flex items-center gap-1 rounded-full py-0.5 pr-1 pl-2 text-[0.7rem]'>
          {slideCount > 1
            ? `Carousel · ${slideCount}`
            : item.mediaKind === 'video'
              ? 'Video'
              : 'Photo'}{' '}
          ✓
          <button
            type='button'
            className='hover:bg-blush grid size-4 place-items-center rounded-full'
            aria-label='Remove all photos and videos'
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
      ) : null}
      {slideCount < maxFiles && (
        <Button
          variant='outline'
          size='xs'
          className='rounded-full'
          disabled={pending}
          onClick={() => fileRef.current?.click()}
        >
          {pending ? <Icons.spinner className='size-3 animate-spin' /> : null}
          {isTikTok ? 'Add video' : item.mediaKind ? 'Add more' : 'Add photo/video'}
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
      {queued && (
        <span className='bg-champagne/40 text-gold-ink inline-flex items-center gap-1 rounded-full py-0.5 pr-1 pl-2 text-[0.7rem]'>
          <Icons.calendarEvent className='size-3' aria-hidden />
          {schedule.status === 'publishing'
            ? 'Posting now…'
            : `Posts ${whenLabel(schedule.publishAt)}`}
          <button
            type='button'
            className='hover:bg-champagne grid size-4 place-items-center rounded-full'
            aria-label='Cancel the scheduled post'
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                const result = await cancelScheduleAction({ itemId: item.id });
                if (result.ok) toast.success('Schedule cancelled');
                else toast.error(result.error);
              })
            }
          >
            <Icons.close className='size-3' aria-hidden />
          </button>
        </span>
      )}
      {schedule?.status === 'failed' && (
        <p className='text-destructive w-full text-[0.7rem]'>
          Didn’t post: {schedule.lastError ?? 'Instagram refused it.'} Fix it and schedule again.
        </p>
      )}
      {canPost && !queued && !picking && (
        <Button
          variant='outline'
          size='xs'
          className='rounded-full'
          disabled={pending}
          onClick={() => setPicking(true)}
        >
          <Icons.calendarEvent className='size-3' aria-hidden />
          Schedule
        </Button>
      )}
      {picking && (
        <div className='flex w-full flex-wrap items-center gap-1.5'>
          <label htmlFor={`when-${item.id}`} className='sr-only'>
            Post at
          </label>
          <input
            id={`when-${item.id}`}
            type='datetime-local'
            value={when}
            onChange={(e) => setWhen(e.target.value)}
            className='border-input bg-card h-8 min-w-0 flex-1 rounded-lg border px-2 text-base md:text-xs'
          />
          <Button
            size='xs'
            className='rounded-full'
            disabled={pending || !when}
            onClick={saveSchedule}
          >
            Save
          </Button>
          <Button
            variant='ghost'
            size='xs'
            className='rounded-full'
            disabled={pending}
            onClick={() => setPicking(false)}
          >
            Cancel
          </Button>
        </div>
      )}
      {canPost && !queued && (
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
      {isTikTok && tiktokReady && item.mediaKind === 'video' && item.caption?.trim() && (
        <TikTokPost itemId={item.id} />
      )}
    </div>
  );
}
