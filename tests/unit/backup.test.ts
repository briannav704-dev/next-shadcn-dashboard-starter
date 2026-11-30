import { describe, expect, it } from 'vitest';

import { buildBackup, weeklyBackup } from '@/server/backup';
import type { OwnerSession } from '@/server/session';

function fakeSession() {
  const files = new Map<string, { json: string; createdAt: string }>();
  const listed: string[] = [];
  const session = {
    mode: 'demo',
    profile: {
      id: 'o',
      email: 'o@example.com',
      displayName: 'Owner',
      businessName: 'Kouture',
      timezone: 'America/New_York'
    },
    repos: {
      entities: (key: string) => ({
        list: async () => {
          listed.push(key);
          return key === 'kouture.clients' ? [{ id: 'c1', fullName: 'Amara' }] : [];
        }
      }),
      team: { listTasks: async () => [], listMessages: async () => [] },
      assistant: { listTasks: async () => [], listMessages: async () => [] },
      core: { listApprovals: async () => [{ id: 'a1' }] },
      backups: {
        async save(name: string, json: string) {
          files.set(name, { json, createdAt: clock.now.toISOString() });
        },
        async list() {
          return [...files.entries()]
            .map(([name, f]) => ({ name, createdAt: f.createdAt, bytes: f.json.length }))
            .toSorted((a, b) => b.name.localeCompare(a.name));
        },
        async downloadUrl(name: string) {
          return name;
        },
        async remove(name: string) {
          files.delete(name);
        }
      }
    }
  } as unknown as OwnerSession;
  const clock = { now: new Date('2026-12-01T15:00:00Z') };
  return { session, files, listed, clock };
}

describe('backups', () => {
  it('copies every record type except social connections', async () => {
    const { session, listed } = fakeSession();
    const backup = JSON.parse(await buildBackup(session, new Date('2026-12-01T15:00:00Z')));
    expect(backup.tables['kouture.clients']).toEqual([{ id: 'c1', fullName: 'Amara' }]);
    expect(backup.tables['core.approvals']).toEqual([{ id: 'a1' }]);
    expect(backup.counts['kouture.clients']).toBe(1);
    expect(listed).not.toContain('kouture.social_tokens');
    expect(backup.tables).not.toHaveProperty('kouture.social_tokens');
  });

  it('saves once a week and keeps the last eight', async () => {
    const { session, files, clock } = fakeSession();
    expect(await weeklyBackup(session, clock.now)).toBe(true);
    clock.now = new Date('2026-12-04T15:00:00Z');
    expect(await weeklyBackup(session, clock.now)).toBe(false);
    for (let week = 1; week <= 9; week++) {
      clock.now = new Date(Date.parse('2026-12-01T15:00:00Z') + week * 7 * 86_400_000);
      expect(await weeklyBackup(session, clock.now)).toBe(true);
    }
    expect(files.size).toBe(8);
    expect([...files.keys()].toSorted()[0]).toBe('kouture-backup-2026-12-15.json');
  });
});
