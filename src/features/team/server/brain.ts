import 'server-only';

import { loadLifeSnapshot } from '@/features/assistant/server/run-assistant';
import { runAssistant } from '@/features/assistant/rules';
import { dayKey } from '@/lib/dates';
import { BUSINESS } from '@/config/business';
import { engagement } from '@/features/social/lib/stats';
import { DAILY_AI_MESSAGES, aiJson, aiReply } from '@/server/ai';
import { readEnv } from '@/server/env';
import type { AgentKey } from '@/server/data/types';
import { AppError } from '@/server/errors';
import type { OwnerSession } from '@/server/session';

import {
  type BrandVoice,
  ROOM_SCHEMA,
  type RoomMessage,
  agentSystemPrompt,
  assistantSystemPrompt,
  captionSystemPrompt,
  parseRoom,
  roomSystemPrompt,
  roomTurns,
  toTurns
} from '../brain';
import { runTeam } from '../rules';

import { loadTeamSnapshot } from './run-team';

/** Stops a runaway loop from running up the bill; counts the owner's messages today. */
export async function assertUnderDailyCap(session: OwnerSession, now: Date): Promise<void> {
  const { team, assistant } = session.repos;
  const tz = session.profile.timezone;
  const today = dayKey(now, tz);
  const limit = DAILY_AI_MESSAGES * 4;
  const [direct, room, life] = await Promise.all([
    team.listMessages({ limit }),
    team.listMessages({ thread: 'room', limit }),
    assistant.listMessages(limit)
  ]);
  const sentToday = [...direct, ...room, ...life].filter(
    (m) => m.author === 'owner' && dayKey(new Date(m.createdAt), tz) === today
  ).length;
  if (sentToday >= DAILY_AI_MESSAGES) {
    throw new AppError(
      'INVALID',
      `That’s ${DAILY_AI_MESSAGES} messages today, the daily safety limit. The team will be back tomorrow.`
    );
  }
}

export async function loadVoice(session: OwnerSession): Promise<BrandVoice | null> {
  const [row] = await session.repos
    .entities('kouture.brand_voice')
    .list({ limit: 1 })
    .catch(() => []);
  return row ?? null;
}

async function teamContext(session: OwnerSession, now: Date) {
  const [snapshot, openTasks, voice] = await Promise.all([
    loadTeamSnapshot(session, now),
    session.repos.team.listTasks({ status: 'open' }),
    loadVoice(session)
  ]);
  return { report: runTeam(snapshot), openTasks, voice };
}

/** The agent's reply to the latest message in its direct chat. */
export async function agentReply(
  session: OwnerSession,
  agent: AgentKey,
  now = new Date()
): Promise<string> {
  const [context, history] = await Promise.all([
    teamContext(session, now),
    session.repos.team.listMessages({ agentKey: agent, limit: 20 })
  ]);
  const system = agentSystemPrompt({
    agent,
    ...context,
    now,
    timeZone: session.profile.timezone
  });
  return aiReply(system, toTurns(history));
}

/** A short team meeting about the owner's question, CEO last. */
export async function roomMeeting(
  session: OwnerSession,
  question: string,
  now = new Date()
): Promise<RoomMessage[]> {
  const [context, history] = await Promise.all([
    teamContext(session, now),
    session.repos.team.listMessages({ thread: 'room', limit: 24 })
  ]);
  const system = roomSystemPrompt({ ...context, now, timeZone: session.profile.timezone });
  // The owner's question is already saved, so it's the newest message in history.
  const earlier =
    history[0]?.author === 'owner' && history[0].body === question ? history.slice(1) : history;
  return aiJson(system, roomTurns(earlier, question), ROOM_SCHEMA, parseRoom);
}

/** Sophie's reply to the latest message in her chat. */
export async function assistantReply(session: OwnerSession, now = new Date()): Promise<string> {
  const [snapshot, openItems, history] = await Promise.all([
    loadLifeSnapshot(session, now),
    session.repos.assistant.listTasks({ status: 'open' }),
    session.repos.assistant.listMessages(20)
  ]);
  const system = assistantSystemPrompt({
    briefing: runAssistant(snapshot).briefing,
    openItems,
    now,
    timeZone: session.profile.timezone
  });
  return aiReply(system, toTurns(history));
}

/** Linda's caption for a planned post, from its title, notes and the best recent captions. */
export async function writeCaption(
  session: OwnerSession,
  item: { title: string; kind: string; notes: string | null; caption: string | null }
): Promise<string> {
  const [voice, posts] = await Promise.all([
    loadVoice(session),
    session.repos
      .entities('kouture.social_posts')
      .list({ order: [{ field: 'postedAt', ascending: false }], limit: 40 })
      .catch(() => [])
  ]);
  const topCaptions = posts
    .filter((p) => p.platform === 'instagram' && p.caption)
    .toSorted((a, b) => engagement(b) - engagement(a))
    .slice(0, 4)
    .map((p) => (p.caption ?? '').replace(/\s+/g, ' ').slice(0, 300));
  const system = captionSystemPrompt({
    voice,
    topCaptions,
    bookingUrl: readEnv().NAILZY_BOOKING_URL ?? BUSINESS.nailzyBookingUrl
  });
  const request = [
    `Post: ${item.title} (${item.kind})`,
    item.notes ? `Her notes: ${item.notes}` : null,
    item.caption ? `Her current draft, to improve: ${item.caption}` : null
  ]
    .filter(Boolean)
    .join('\n');
  const caption = await aiReply(system, [{ role: 'user', content: request }]);
  return caption
    .replace(/^["“]|["”]$/g, '')
    .trim()
    .slice(0, 2200);
}
