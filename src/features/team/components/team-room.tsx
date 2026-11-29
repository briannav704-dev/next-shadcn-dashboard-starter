'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { toast } from 'sonner';

import { Icons } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { AgentKey } from '@/server/data/types';

import { AGENTS } from '../agents';
import { askTeamRoomAction } from '../server/actions';

type RoomMessage = {
  id: string;
  agentKey: AgentKey;
  author: 'owner' | 'agent';
  body: string;
  createdAt: string;
};

const STARTERS = [
  'How can I fill my open spots this week?',
  'What should I promote this month?',
  'How did last month go, and what should change?'
];

/** The whole team discussing one question, CEO last with the plan. */
export function TeamRoom({
  messages,
  timeZone,
  aiOn
}: {
  /** Oldest first. */
  messages: RoomMessage[];
  timeZone: string;
  aiOn: boolean;
}) {
  const [draft, setDraft] = useState('');
  const [pending, startTransition] = useTransition();
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, pending]);

  function ask(body: string) {
    if (!body.trim()) return;
    startTransition(async () => {
      const result = await askTeamRoomAction({ body });
      if (result.ok) setDraft('');
      else toast.error(result.error);
    });
  }

  const time = (iso: string) =>
    new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone
    }).format(new Date(iso));

  return (
    <div className='flex flex-col'>
      <div
        className='bg-muted/30 max-h-[34rem] min-h-56 space-y-3 overflow-y-auto rounded-2xl p-3'
        role='log'
        aria-label='Team room'
      >
        {messages.length === 0 && (
          <p className='text-muted-foreground py-8 text-center text-sm'>
            Ask the team anything. Whoever it concerns will weigh in, and Valentina wraps up with a
            plan.
          </p>
        )}
        {messages.map((m) => (
          <div
            key={m.id}
            className={cn('flex', m.author === 'owner' ? 'justify-end' : 'justify-start')}
          >
            <div
              className={cn(
                'max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-line',
                m.author === 'owner'
                  ? 'bg-rose text-primary-foreground rounded-br-md'
                  : 'bg-card border-border/60 rounded-bl-md border'
              )}
            >
              {m.author === 'agent' && (
                <p className='text-gold-ink mb-1 text-[0.65rem] font-medium tracking-wide'>
                  {AGENTS[m.agentKey].name} · {AGENTS[m.agentKey].title}
                </p>
              )}
              {m.body}
              <p
                className={cn(
                  'mt-1 text-[0.65rem]',
                  m.author === 'owner' ? 'text-primary-foreground/75' : 'text-muted-foreground'
                )}
              >
                {time(m.createdAt)}
              </p>
            </div>
          </div>
        ))}
        {pending && (
          <p className='text-muted-foreground animate-pulse text-xs' aria-live='polite'>
            The team is talking it over…
          </p>
        )}
        <div ref={endRef} />
      </div>
      {aiOn && messages.length === 0 && (
        <div className='mt-3 flex flex-wrap gap-2'>
          {STARTERS.map((q) => (
            <Button
              key={q}
              variant='outline'
              size='sm'
              className='h-auto rounded-full py-1.5 text-left whitespace-normal'
              disabled={pending}
              onClick={() => ask(q)}
            >
              {q}
            </Button>
          ))}
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(draft.trim());
        }}
        className='mt-3 flex items-end gap-2'
      >
        <label htmlFor='room-question' className='sr-only'>
          Ask the team
        </label>
        <textarea
          id='room-question'
          rows={2}
          value={draft}
          maxLength={2000}
          disabled={!aiOn}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={aiOn ? 'Ask the whole team…' : 'Switch on the AI brain to use the team room'}
          className='border-input bg-card focus-visible:border-ring focus-visible:ring-ring/40 min-h-11 flex-1 resize-y rounded-2xl border px-3 py-2 text-base outline-none focus-visible:ring-3 disabled:opacity-60 md:text-sm'
        />
        <Button
          type='submit'
          size='icon-lg'
          className='rounded-full'
          disabled={!aiOn || pending || !draft.trim()}
          aria-label='Send'
        >
          {pending ? <Icons.spinner className='animate-spin' /> : <Icons.send />}
        </Button>
      </form>
    </div>
  );
}
