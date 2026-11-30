import { BUSINESS } from '@/config/business';
import { ASSISTANT } from '@/features/assistant/rules';
import type { AgentKey, AgentMessage, AgentTask } from '@/server/data/types';

import { AGENTS, TEAM_ORDER } from './agents';
import type { TeamReport } from './rules';

// Prompt building for the AI brain. Pure functions, so they're unit-tested
// without calling the model. The model only ever sees what's put here: the
// team's own findings and briefings, never phone numbers, emails, client notes
// or journal text.

export type BrandVoice = { description: string | null; examples: string | null };
export type Turn = { role: 'user' | 'assistant'; content: string };

const HOUSE_RULES = `How you work:
- You advise and draft. You can't send, post, buy, book, cancel or change anything yourself. Anything that leaves the app (a text, an email, a post, a purchase) goes to her Approvals inbox, and she does it or approves it. Never say you've done something outward.
- Use only the facts below and what she tells you. If you don't know, say so and say where in the app to look. Never invent numbers, clients, bookings or prices.
- She reads on her phone: keep replies short (2 to 6 sentences, or a short list). Plain text, no headings, no tables.
- Talk to her like a trusted colleague: warm, direct, practical. Money is in US dollars.
- Never give legal or tax advice as certain; for taxes, suggest she confirm with a tax professional.`;

function voiceSection(voice: BrandVoice | null): string {
  const description = voice?.description?.trim();
  const examples = voice?.examples?.trim();
  if (!description && !examples) {
    return 'Brand voice: not set yet. Write client-facing words warm, upbeat and short, and suggest she fill in "Your brand voice" on the team page.';
  }
  return [
    'Brand voice: whenever you write words a client will read (texts, captions, emails, replies), match this voice exactly.',
    description ? `How she describes it: ${description}` : null,
    examples ? `Examples she wrote herself:\n${examples}` : null
  ]
    .filter(Boolean)
    .join('\n');
}

function factsSection(report: TeamReport, openTasks: AgentTask[]): string {
  const briefings = TEAM_ORDER.map(
    (key) => `${AGENTS[key].name} (${AGENTS[key].title}): ${report.briefings[key]}`
  ).join('\n');
  const items = openTasks.length
    ? openTasks
        .map(
          (t) =>
            `- [${t.severity}] ${AGENTS[t.agentKey].name}: ${t.title}${t.detail ? ` (${t.detail})` : ''}`
        )
        .join('\n')
    : '- Nothing open.';
  return `Today's briefings from the team's checks:\n${briefings}\n\nOpen items:\n${items}`;
}

function today(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone
  }).format(now);
}

export function agentSystemPrompt(input: {
  agent: AgentKey;
  report: TeamReport;
  openTasks: AgentTask[];
  voice: BrandVoice | null;
  now: Date;
  timeZone: string;
}): string {
  const a = AGENTS[input.agent];
  const team = TEAM_ORDER.filter((k) => k !== a.key)
    .map((k) => `${AGENTS[k].name} (${AGENTS[k].title})`)
    .join(', ');
  return `You are ${a.name}, the ${a.title} on the AI management team for ${BUSINESS.name}, a nail salon run by its owner. You're chatting one-on-one with the owner in her Kouture Life OS app.

Your job: ${a.mission}
You watch: ${a.watches.join('; ')}.
${a.drafts.length ? `You may draft for her approval: ${a.drafts.join('; ')}.` : 'You advise; you don’t draft outward messages.'}
Your teammates: ${team}. If a question is really theirs, answer briefly and point her to them.

${HOUSE_RULES}

${voiceSection(input.voice)}

Today is ${today(input.now, input.timeZone)}.

${factsSection(input.report, input.openTasks)}`;
}

export function roomSystemPrompt(input: {
  report: TeamReport;
  openTasks: AgentTask[];
  voice: BrandVoice | null;
  now: Date;
  timeZone: string;
}): string {
  const roster = TEAM_ORDER.map(
    (k) => `- ${k}: ${AGENTS[k].name}, ${AGENTS[k].title}. ${AGENTS[k].mission}`
  ).join('\n');
  return `You are running a short meeting of the AI management team for ${BUSINESS.name}, a nail salon. The owner has brought a question to the team room in her Kouture Life OS app.

The team:
${roster}

Write the meeting as 2 to 5 short messages. Only the members whose job the question touches speak, each in their own role, building on what the others said (agreeing, adding a number, or flagging a risk). Valentina (ceo) always speaks last with the plan: one to three concrete next steps, saying who does what and what needs the owner's approval.

${HOUSE_RULES}
- Each message is 1 to 4 sentences. Don't repeat what a teammate already said.

${voiceSection(input.voice)}

Today is ${today(input.now, input.timeZone)}.

${factsSection(input.report, input.openTasks)}`;
}

export function assistantSystemPrompt(input: {
  briefing: string;
  openItems: { title: string; detail: string | null }[];
  now: Date;
  timeZone: string;
}): string {
  const items = input.openItems.length
    ? input.openItems.map((t) => `- ${t.title}${t.detail ? ` (${t.detail})` : ''}`).join('\n')
    : '- Nothing open.';
  return `You are ${ASSISTANT.name}, the owner's personal assistant for the "My Life" side of her Kouture Life OS app (her personal life, separate from the salon).

Your job: ${ASSISTANT.mission}
You watch: ${ASSISTANT.watches.join(', ')}. You never read her journal entries, only whether she wrote.

${HOUSE_RULES}
- Be encouraging, never preachy about money, food, fitness or habits.

Today is ${today(input.now, input.timeZone)}.

Today's briefing from your checks:
${input.briefing}

Open items:
${items}`;
}

/**
 * Chat history (newest first, as stored) to alternating model turns. Merges
 * same-author runs and drops leading assistant turns, since the conversation
 * must start and end with the owner.
 */
export function toTurns(messages: { author: string; body: string }[], max = 20): Turn[] {
  const turns: Turn[] = [];
  for (const m of messages.slice(0, max).toReversed()) {
    const role = m.author === 'owner' ? 'user' : 'assistant';
    const last = turns.at(-1);
    if (last?.role === role) last.content += `\n\n${m.body}`;
    else turns.push({ role, content: m.body });
  }
  while (turns[0]?.role === 'assistant') turns.shift();
  return turns;
}

/** The room transcript goes in as one owner turn, so each reply is a fresh meeting. */
export function roomTurns(history: AgentMessage[], question: string, max = 24): Turn[] {
  const transcript = history
    .slice(0, max)
    .toReversed()
    .map((m) =>
      m.author === 'owner'
        ? `Owner: ${m.body}`
        : `${AGENTS[m.agentKey].name} (${AGENTS[m.agentKey].title}): ${m.body}`
    )
    .join('\n');
  return [
    {
      role: 'user',
      content: transcript
        ? `Earlier in the team room:\n${transcript}\n\nThe owner now asks: ${question}`
        : `The owner asks: ${question}`
    }
  ];
}

export const ROOM_SCHEMA = {
  type: 'object',
  properties: {
    messages: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          agent: { type: 'string', enum: [...TEAM_ORDER] },
          text: { type: 'string' }
        },
        required: ['agent', 'text'],
        additionalProperties: false
      }
    }
  },
  required: ['messages'],
  additionalProperties: false
} as const;

export type RoomMessage = { agent: AgentKey; text: string };

/** Validates the model's meeting: known agents, non-empty text, the CEO closing. */
export function parseRoom(value: unknown): RoomMessage[] {
  const list = (value as { messages?: unknown })?.messages;
  if (!Array.isArray(list)) throw new Error('missing messages');
  const messages = list
    .filter(
      (m): m is RoomMessage =>
        typeof m?.agent === 'string' &&
        m.agent in AGENTS &&
        typeof m?.text === 'string' &&
        m.text.trim().length > 0
    )
    .slice(0, 6)
    .map((m) => ({ agent: m.agent, text: m.text.trim().slice(0, 2000) }));
  if (messages.length === 0) throw new Error('no usable messages');
  return messages;
}

/** Linda writing one Instagram caption, in the owner's voice, from what has worked before. */
export function captionSystemPrompt(input: {
  voice: BrandVoice | null;
  topCaptions: string[];
  bookingUrl: string;
}): string {
  const linda = AGENTS.social_media_manager;
  const examples = input.topCaptions.length
    ? `Captions from her best-performing recent posts:\n${input.topCaptions.map((c) => `- ${c}`).join('\n')}`
    : 'No past post numbers yet.';
  return `You are ${linda.name}, the ${linda.title} for ${BUSINESS.name}, a nail salon. Write one Instagram caption for the owner to post.

${voiceSection(input.voice)}

${examples}

Rules:
- Reply with the caption only: no quotes, no preamble, no "Here's your caption".
- Hook in the first line. Keep it short and natural, 1 to 4 short lines, emojis only if her voice uses them.
- End with a soft call to book, e.g. "Book through the link in bio" (booking page: ${input.bookingUrl}). Don't paste the link itself.
- Then a blank line and 5 to 10 relevant hashtags (nails, the style, the city if she mentions one).
- Never invent prices, discounts, dates or client names that aren't in the request.`;
}

export const WEEK_PLAN_SCHEMA = {
  type: 'object',
  properties: {
    posts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          day: { type: 'string', description: 'YYYY-MM-DD' },
          time: { type: 'string', description: 'HH:MM, 24-hour, her local time' },
          format: { type: 'string', enum: ['photo', 'carousel', 'reel'] },
          shoot: { type: 'string', description: 'What to photograph or film' },
          caption: { type: 'string' }
        },
        required: ['title', 'day', 'time', 'format', 'shoot', 'caption'],
        additionalProperties: false
      }
    }
  },
  required: ['posts'],
  additionalProperties: false
} as const;

export type PlannedPost = {
  title: string;
  day: string;
  time: string;
  format: 'photo' | 'carousel' | 'reel';
  shoot: string;
  caption: string;
};

/** Keeps 3–5 sensible posts inside the next seven days, one per day at most. */
export function parseWeekPlan(value: unknown, days: string[]): PlannedPost[] {
  const list = (value as { posts?: unknown })?.posts;
  if (!Array.isArray(list)) throw new Error('missing posts');
  const allowed = new Set(days);
  const used = new Set<string>();
  const posts: PlannedPost[] = [];
  for (const p of list as Partial<PlannedPost>[]) {
    if (!p || typeof p.title !== 'string' || typeof p.caption !== 'string') continue;
    if (typeof p.day !== 'string' || !allowed.has(p.day) || used.has(p.day)) continue;
    const time =
      typeof p.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(p.time) ? p.time : '18:00';
    const format = ['photo', 'carousel', 'reel'].includes(p.format ?? '') ? p.format! : 'photo';
    used.add(p.day);
    posts.push({
      title: p.title.trim().slice(0, 160),
      day: p.day,
      time,
      format,
      shoot: typeof p.shoot === 'string' ? p.shoot.trim().slice(0, 500) : '',
      caption: p.caption.trim().slice(0, 2200)
    });
    if (posts.length === 5) break;
  }
  if (posts.length === 0) throw new Error('no usable posts');
  return posts.toSorted((a, b) => a.day.localeCompare(b.day));
}

/** Linda planning the coming week of Instagram, from what has worked and what's booked. */
export function weekPlanSystemPrompt(input: {
  voice: BrandVoice | null;
  days: { day: string; weekday: string }[];
  stats: string;
  alreadyPlanned: string[];
  services: string[];
  bookingUrl: string;
}): string {
  const linda = AGENTS.social_media_manager;
  return `You are ${linda.name}, the ${linda.title} for ${BUSINESS.name}, a nail salon. Plan the owner's Instagram for the next seven days.

${voiceSection(input.voice)}

What her numbers say:
${input.stats}

Her services: ${input.services.length ? input.services.join(', ') : 'nail sets, fills, manicures, pedicures and nail art'}.
Already planned this week (don't repeat these): ${input.alreadyPlanned.length ? input.alreadyPlanned.join('; ') : 'nothing'}.

Days you can use (her local dates): ${input.days.map((d) => `${d.weekday} ${d.day}`).join(', ')}.

Rules:
- 3 to 5 posts, at most one per day, favouring the format and weekday that do best for her.
- Feed posts and Reels only (no stories). Mix it up: finished sets, before-and-after, a quick video of the process, a tip, a promo or availability post.
- "shoot" tells her exactly what to photograph or film in one sentence, using work she already does in the chair.
- Captions follow her brand voice: hook first line, 1 to 4 short lines, a soft call to book through the link in bio (booking page: ${input.bookingUrl}; don't paste it), then 5 to 10 hashtags.
- time is when her followers are likely online; evenings around 18:00–20:00 unless her numbers say otherwise.
- Never invent prices, discounts, dates or client names.`;
}

export const REPLIES_SCHEMA = {
  type: 'object',
  properties: {
    replies: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, reply: { type: 'string' } },
        required: ['id', 'reply'],
        additionalProperties: false
      }
    }
  },
  required: ['replies'],
  additionalProperties: false
} as const;

/** Only replies to comments that were asked about, trimmed to Instagram's length. */
export function parseReplies(value: unknown, ids: string[]): Map<string, string> {
  const list = (value as { replies?: unknown })?.replies;
  if (!Array.isArray(list)) throw new Error('missing replies');
  const allowed = new Set(ids);
  const out = new Map<string, string>();
  for (const r of list as { id?: unknown; reply?: unknown }[]) {
    if (typeof r?.id !== 'string' || !allowed.has(r.id) || typeof r.reply !== 'string') continue;
    const reply = r.reply.trim().slice(0, 2200);
    if (reply) out.set(r.id, reply);
  }
  return out;
}

/** Linda drafting replies to Instagram comments in the owner's voice. */
export function commentRepliesSystemPrompt(input: {
  voice: BrandVoice | null;
  bookingUrl: string;
}): string {
  const linda = AGENTS.social_media_manager;
  return `You are ${linda.name}, the ${linda.title} for ${BUSINESS.name}, a nail salon. Draft a reply to each Instagram comment for the owner to check and send.

${voiceSection(input.voice)}

Rules:
- One short, warm reply per comment (1–2 sentences), in her voice. Use their @username only if it reads naturally.
- Compliments: thank them. Questions about booking or availability: point them to the link in bio (booking page: ${input.bookingUrl}; don't paste it). Questions about price or anything you don't know: invite them to DM, never guess.
- Never invent prices, discounts, dates or promises. No hashtags.
- Complaints or anything sensitive: a kind line inviting them to DM so she can make it right.
- Reply with JSON only: {"replies":[{"id": "<comment id>", "reply": "<text>"}]}`;
}
