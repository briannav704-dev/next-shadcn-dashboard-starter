'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';

import { Icons } from '@/components/icons';
import { Button } from '@/components/ui/button';

import {
  draftRepliesAction,
  ignoreCommentAction,
  refreshCommentsAction,
  sendReplyAction
} from '../server/comment-actions';

export type InboxComment = {
  id: string;
  username: string | null;
  body: string;
  commentedAt: string;
  status: 'new' | 'drafted';
  draft: string | null;
  postLabel: string;
};

function CommentRow({ comment, timeZone }: { comment: InboxComment; timeZone: string }) {
  const [text, setText] = useState(comment.draft ?? '');
  const [pending, startTransition] = useTransition();
  const when = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone
  }).format(new Date(comment.commentedAt));

  return (
    <li className='py-3'>
      <p className='text-muted-foreground text-xs'>
        <span className='text-foreground font-medium'>@{comment.username ?? 'someone'}</span> ·{' '}
        {when} · on “{comment.postLabel}”
      </p>
      <p className='mt-1 text-sm leading-relaxed'>{comment.body}</p>
      <label htmlFor={`reply-${comment.id}`} className='sr-only'>
        Reply to @{comment.username ?? 'someone'}
      </label>
      <textarea
        id={`reply-${comment.id}`}
        rows={2}
        maxLength={2200}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={comment.status === 'drafted' ? '' : 'Write a reply…'}
        className='border-input bg-card focus-visible:border-ring focus-visible:ring-ring/40 mt-2 w-full resize-y rounded-xl border px-3 py-2 text-base outline-none focus-visible:ring-3 md:text-sm'
      />
      <div className='mt-2 flex flex-wrap items-center gap-2'>
        {comment.status === 'drafted' && (
          <span className='text-gold-ink text-[0.7rem]'>
            Drafted by Linda · edit before sending
          </span>
        )}
        <Button
          variant='ghost'
          size='sm'
          className='ml-auto rounded-full'
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              const result = await ignoreCommentAction({ commentId: comment.id });
              if (!result.ok) toast.error(result.error);
            })
          }
        >
          Ignore
        </Button>
        <Button
          size='sm'
          className='rounded-full'
          disabled={pending || !text.trim()}
          onClick={() =>
            startTransition(async () => {
              const result = await sendReplyAction({ commentId: comment.id, message: text });
              if (result.ok) toast.success('Reply posted');
              else toast.error(result.error);
            })
          }
        >
          {pending ? (
            <Icons.spinner className='size-4 animate-spin' />
          ) : (
            <Icons.send className='size-4' />
          )}
          Reply
        </Button>
      </div>
    </li>
  );
}

/** Instagram comments waiting for an answer, with Linda's drafts. */
export function CommentsInbox({
  comments,
  aiOn,
  timeZone
}: {
  comments: InboxComment[];
  aiOn: boolean;
  timeZone: string;
}) {
  const [pending, startTransition] = useTransition();
  const undrafted = comments.filter((c) => c.status === 'new').length;
  return (
    <div>
      <div className='flex flex-wrap items-center gap-2'>
        <Button
          variant='outline'
          size='sm'
          className='rounded-full'
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              const result = await refreshCommentsAction();
              if (!result.ok) return void toast.error(result.error);
              toast.success(
                result.data.added ? `${result.data.added} new comments` : 'No new comments'
              );
            })
          }
        >
          Check for new comments
        </Button>
        {aiOn && undrafted > 0 && (
          <Button
            size='sm'
            className='rounded-full'
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                const result = await draftRepliesAction();
                if (!result.ok) return void toast.error(result.error);
                toast.success(`Linda drafted ${result.data.drafted} replies`);
              })
            }
          >
            {pending ? (
              <Icons.spinner className='size-4 animate-spin' />
            ) : (
              <Icons.sparkles className='size-4' aria-hidden />
            )}
            Draft replies with Linda
          </Button>
        )}
      </div>
      {comments.length === 0 ? (
        <p className='text-muted-foreground mt-4 text-sm'>
          You’re all caught up. New comments on your recent posts show up here.
        </p>
      ) : (
        <ul className='divide-border/60 mt-2 divide-y'>
          {comments.map((c) => (
            <CommentRow key={c.id} comment={c} timeZone={timeZone} />
          ))}
        </ul>
      )}
    </div>
  );
}
