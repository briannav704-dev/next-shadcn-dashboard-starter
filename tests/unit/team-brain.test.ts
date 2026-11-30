import { describe, expect, it } from 'vitest';

import { TEAM_ORDER } from '@/features/team/agents';
import {
  agentSystemPrompt,
  assistantSystemPrompt,
  parseRoom,
  roomSystemPrompt,
  roomTurns,
  toTurns
} from '@/features/team/brain';
import type { TeamReport } from '@/features/team/rules';
import type { AgentMessage, AgentTask } from '@/server/data/types';

const NOW = new Date('2026-11-24T15:00:00Z');
const TZ = 'America/New_York';
const report: TeamReport = {
  findings: [],
  drafts: [],
  briefings: Object.fromEntries(
    TEAM_ORDER.map((k) => [k, `${k} briefing: 6 visits booked this week`])
  ) as TeamReport['briefings']
};
const task: AgentTask = {
  id: 't1',
  agentKey: 'client_relations',
  sourceKey: 'cr:due',
  title: '3 clients due for a fill',
  detail: 'Amara, Bianca, Chloe',
  severity: 'attention',
  href: null,
  status: 'open',
  createdAt: NOW.toISOString(),
  updatedAt: NOW.toISOString(),
  resolvedAt: null
};

function msg(author: 'owner' | 'agent', body: string, i: number): AgentMessage {
  return {
    id: `m${i}`,
    agentKey: 'ceo',
    author,
    kind: author === 'owner' ? 'note' : 'reply',
    body,
    thread: 'direct',
    createdAt: new Date(NOW.getTime() - i * 60_000).toISOString()
  };
}

describe('AI brain prompts', () => {
  it('gives an agent its role, the house rules, today and the team’s facts', () => {
    const system = agentSystemPrompt({
      agent: 'marketing_director',
      report,
      openTasks: [task],
      voice: { description: 'Playful, says “babe”', examples: 'New set, who dis 💅' },
      now: NOW,
      timeZone: TZ
    });
    expect(system).toContain('You are Mila, the Marketing Director');
    expect(system).toContain("can't send, post, buy");
    expect(system).toContain('Tuesday, November 24, 2026');
    expect(system).toContain('Playful, says “babe”');
    expect(system).toContain('New set, who dis');
    expect(system).toContain('3 clients due for a fill (Amara, Bianca, Chloe)');
    expect(system).toContain('business_analyst briefing');
  });

  it('asks for a brand voice when none is set', () => {
    const system = agentSystemPrompt({
      agent: 'ceo',
      report,
      openTasks: [],
      voice: { description: '  ', examples: null },
      now: NOW,
      timeZone: TZ
    });
    expect(system).toContain('Brand voice: not set yet');
    expect(system).toContain('- Nothing open.');
  });

  it('runs the team room with the CEO closing', () => {
    const system = roomSystemPrompt({ report, openTasks: [], voice: null, now: NOW, timeZone: TZ });
    expect(system).toContain('Valentina (ceo) always speaks last');
    for (const key of TEAM_ORDER) expect(system).toContain(`- ${key}:`);
  });

  it('keeps Sophie to My Life and away from journal text', () => {
    const system = assistantSystemPrompt({
      briefing: '2 tasks due today.',
      openItems: [{ title: 'Pay rent', detail: null }],
      now: NOW,
      timeZone: TZ
    });
    expect(system).toContain('You are Sophie');
    expect(system).toContain('never read her journal');
    expect(system).toContain('- Pay rent');
  });
});

describe('chat turns', () => {
  it('orders oldest first, merges runs and starts with the owner', () => {
    // Stored newest first.
    const history = [
      msg('owner', 'And this week?', 0),
      msg('agent', 'Up 12%.', 1),
      msg('owner', 'Second thought', 2),
      msg('owner', 'How was November?', 3),
      msg('agent', 'Daily briefing', 4)
    ];
    expect(toTurns(history)).toEqual([
      { role: 'user', content: 'How was November?\n\nSecond thought' },
      { role: 'assistant', content: 'Up 12%.' },
      { role: 'user', content: 'And this week?' }
    ]);
  });

  it('puts the room transcript and the new question in one owner turn', () => {
    const turns = roomTurns(
      [
        { ...msg('agent', 'Up 12%.', 0), agentKey: 'business_analyst' },
        msg('owner', 'November?', 1)
      ],
      'What next?'
    );
    expect(turns).toHaveLength(1);
    expect(turns[0].content).toBe(
      'Earlier in the team room:\nOwner: November?\nAna (Business Analyst): Up 12%.\n\nThe owner now asks: What next?'
    );
    expect(roomTurns([], 'Hi')[0].content).toBe('The owner asks: Hi');
  });
});

describe('parseRoom', () => {
  it('keeps known agents with real text', () => {
    expect(
      parseRoom({
        messages: [
          { agent: 'marketing_director', text: '  Post the chrome set. ' },
          { agent: 'hacker', text: 'x' },
          { agent: 'finance_manager', text: '' },
          { agent: 'ceo', text: 'Plan: Mila drafts it.' }
        ]
      })
    ).toEqual([
      { agent: 'marketing_director', text: 'Post the chrome set.' },
      { agent: 'ceo', text: 'Plan: Mila drafts it.' }
    ]);
  });

  it('rejects an empty or malformed meeting', () => {
    expect(() => parseRoom({ messages: [] })).toThrow();
    expect(() => parseRoom({})).toThrow();
    expect(() => parseRoom(null)).toThrow();
  });
});

describe('Linda’s week plan', () => {
  const days = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'];
  const post = (day: string, extra: Record<string, unknown> = {}) => ({
    title: `Post ${day}`,
    day,
    time: '19:00',
    format: 'reel',
    shoot: 'Film the chrome powder going on',
    caption: 'Chrome season ✨',
    ...extra
  });

  it('keeps posts inside the week, one per day, sorted, at most five', async () => {
    const { parseWeekPlan } = await import('@/features/team/brain');
    const plan = parseWeekPlan(
      {
        posts: [
          post('2026-12-03'),
          post('2026-12-01', { time: '25:99', format: 'story' }),
          post('2026-12-03', { title: 'Same day again' }),
          post('2027-01-01'),
          post('2026-12-02'),
          post('2026-12-04'),
          post('2026-12-05')
        ]
      },
      days
    );
    expect(plan.map((p) => p.day)).toEqual(days);
    expect(plan[0]).toMatchObject({ time: '18:00', format: 'photo' });
    expect(plan.some((p) => p.title === 'Same day again')).toBe(false);
  });

  it('rejects an empty plan', async () => {
    const { parseWeekPlan } = await import('@/features/team/brain');
    expect(() => parseWeekPlan({ posts: [post('2030-01-01')] }, days)).toThrow();
  });

  it('plans from her numbers and voice, without inventing offers', async () => {
    const { weekPlanSystemPrompt } = await import('@/features/team/brain');
    const system = weekPlanSystemPrompt({
      voice: { description: 'Sweet and bubbly', examples: null },
      days: [{ day: '2026-12-01', weekday: 'Tuesday' }],
      stats: 'Reels get the most engagement.',
      alreadyPlanned: ['Gift card promo (2026-12-03)'],
      services: ['Gel-X Full Set'],
      bookingUrl: 'https://book.example.com'
    });
    expect(system).toContain('Sweet and bubbly');
    expect(system).toContain('Reels get the most engagement.');
    expect(system).toContain('Gift card promo (2026-12-03)');
    expect(system).toContain('Tuesday 2026-12-01');
    expect(system).toContain('Never invent prices');
  });
});

describe('comment replies', () => {
  it('keeps only replies for the comments asked about', async () => {
    const { parseReplies } = await import('@/features/team/brain');
    const replies = parseReplies(
      {
        replies: [
          { id: 'a', reply: '  Thank you love! 💕 ' },
          { id: 'zzz', reply: 'not asked' },
          { id: 'b', reply: '' }
        ]
      },
      ['a', 'b']
    );
    expect([...replies]).toEqual([['a', 'Thank you love! 💕']]);
    expect(() => parseReplies({}, ['a'])).toThrow();
  });

  it('sends price questions to DMs and never invents offers', async () => {
    const { commentRepliesSystemPrompt } = await import('@/features/team/brain');
    const system = commentRepliesSystemPrompt({ voice: null, bookingUrl: 'https://b.example' });
    expect(system).toContain('invite them to DM, never guess');
    expect(system).toContain('Never invent prices');
  });
});
