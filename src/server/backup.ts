import 'server-only';

import { dayKey } from '@/lib/dates';
import { ENTITIES, type EntityKey } from '@/server/entities/definitions';
import type { OwnerSession } from '@/server/session';

// A complete JSON copy of the owner's records, for her own safekeeping. Social
// connection tokens and scheduled-post links are left out: they're secrets or
// expire, and reconnecting recreates them.

const EXCLUDED: EntityKey[] = ['kouture.social_tokens', 'kouture.scheduled_posts'];
const KEEP = 8;
const WEEK_MS = 7 * 86_400_000;

export const BACKUP_VERSION = 1;

export async function buildBackup(session: OwnerSession, now = new Date()): Promise<string> {
  const { repos } = session;
  const keys = (Object.keys(ENTITIES) as EntityKey[]).filter((k) => !EXCLUDED.includes(k));
  const tables: Record<string, unknown[]> = {};
  for (const key of keys) {
    // A table from an update she hasn't run yet is simply missing from the copy.
    tables[key] = await repos
      .entities(key)
      .list()
      .catch(() => []);
  }
  const [agentTasks, agentMessages, roomMessages, assistantTasks, assistantMessages, approvals] =
    await Promise.all([
      repos.team.listTasks({}).catch(() => []),
      repos.team.listMessages({ limit: 5000 }).catch(() => []),
      repos.team.listMessages({ thread: 'room', limit: 5000 }).catch(() => []),
      repos.assistant.listTasks({}).catch(() => []),
      repos.assistant.listMessages(5000).catch(() => []),
      repos.core.listApprovals({ limit: 5000 }).catch(() => [])
    ]);
  Object.assign(tables, {
    'kouture.agent_tasks': agentTasks,
    'kouture.agent_messages': [...agentMessages, ...roomMessages],
    'life.assistant_tasks': assistantTasks,
    'life.assistant_messages': assistantMessages,
    'core.approvals': approvals
  });
  return JSON.stringify({
    app: 'Kouture Life OS',
    version: BACKUP_VERSION,
    createdAt: now.toISOString(),
    owner: { displayName: session.profile.displayName, timezone: session.profile.timezone },
    counts: Object.fromEntries(Object.entries(tables).map(([k, rows]) => [k, rows.length])),
    tables
  });
}

export function backupName(session: OwnerSession, now: Date): string {
  return `kouture-backup-${dayKey(now, session.profile.timezone)}.json`;
}

/** Saves a backup if the newest is a week old (or there's none), keeping the last eight. */
export async function weeklyBackup(session: OwnerSession, now = new Date()): Promise<boolean> {
  const store = session.repos.backups;
  const existing = await store.list();
  const newest = existing[0];
  const newestAt = newest?.createdAt ? Date.parse(newest.createdAt) : Number.NaN;
  if (newest && !Number.isNaN(newestAt) && now.getTime() - newestAt < WEEK_MS) return false;
  await store.save(backupName(session, now), await buildBackup(session, now));
  for (const old of (await store.list()).slice(KEEP)) await store.remove(old.name);
  return true;
}
