import 'server-only';

import { AppError } from '@/server/errors';
import { createSupabaseEntities } from '@/server/entities/supabase-collection';
import type { SupabaseServerClient } from '@/server/supabase';

import { createKoutureRepository } from './kouture-repository';
import { createLifeRepository } from './life-repository';
import { createSupabaseAssistantRepository, createSupabaseTeamRepository } from './team-repository';

import type { Approval, AuditEntry, BackupStore, MediaStore, Repositories } from './types';

type PgError = { message: string; code?: string } | null;

function check<T>(result: { data: T | null; error: PgError }, what: string): T {
  if (result.error) {
    // RLS denials surface as 42501; anything else is an upstream failure.
    if (result.error.code === '42501') throw new AppError('FORBIDDEN', `Not allowed to ${what}.`);
    if (result.error.code === 'PGRST116')
      throw new AppError('NOT_FOUND', `Could not find ${what}.`);
    throw new AppError('UPSTREAM', `Failed to ${what}`, { cause: result.error });
  }
  if (result.data === null) throw new AppError('NOT_FOUND', `Could not find ${what}.`);
  return result.data;
}

type ApprovalRow = {
  id: string;
  domain: Approval['domain'];
  requested_by: string;
  action_type: Approval['actionType'];
  title: string;
  summary: string;
  payload: Record<string, unknown>;
  risk: Approval['risk'];
  status: Approval['status'];
  decision_note: string | null;
  decided_at: string | null;
  expires_at: string;
  created_at: string;
};
const APPROVAL_COLUMNS =
  'id, domain, requested_by, action_type, title, summary, payload, risk, status, decision_note, decided_at, expires_at, created_at';
const toApproval = (r: ApprovalRow): Approval => ({
  id: r.id,
  domain: r.domain,
  requestedBy: r.requested_by,
  actionType: r.action_type,
  title: r.title,
  summary: r.summary,
  payload: r.payload,
  risk: r.risk,
  status: r.status,
  decisionNote: r.decision_note,
  decidedAt: r.decided_at,
  expiresAt: r.expires_at,
  createdAt: r.created_at
});

export function createSupabaseRepositories(
  db: SupabaseServerClient,
  ownerEmail: string
): Repositories {
  const entities = createSupabaseEntities(db);
  const core = db.schema('core');
  // Storage folders are named after the signed-in owner's id.
  const ownerFolder = async () => {
    const { data } = await db.auth.getUser();
    if (!data.user) throw new AppError('UNAUTHENTICATED', 'Please sign in.');
    return data.user.id;
  };

  return {
    life: createLifeRepository(entities),
    entities,

    kouture: createKoutureRepository(entities),
    team: createSupabaseTeamRepository(db),
    assistant: createSupabaseAssistantRepository(db),
    media: createSupabaseMediaStore(db),
    backups: createSupabaseBackupStore(db, ownerFolder),
    scheduler: {
      async enable(endpoint, secretHash) {
        const { data, error } = await db
          .schema('kouture')
          .rpc('enable_post_scheduler', { p_endpoint: endpoint, p_secret_hash: secretHash });
        if (error?.code === '42883' || error?.code === 'PGRST202') {
          throw new AppError(
            'INVALID',
            'Your database needs an update. Paste supabase/update.sql into the Supabase SQL Editor and run it once.'
          );
        }
        if (error) throw new AppError('UPSTREAM', 'Failed to turn on scheduling', { cause: error });
        return data === true;
      }
    },

    core: {
      async getProfile() {
        const { data: auth } = await db.auth.getUser();
        if (!auth.user) throw new AppError('UNAUTHENTICATED', 'Please sign in.');
        const row = check(
          await core
            .from('profiles')
            .select('id, display_name, business_name, timezone')
            .eq('id', auth.user.id)
            .single(),
          'load your profile'
        ) as { id: string; display_name: string; business_name: string; timezone: string };
        return {
          id: row.id,
          email: auth.user.email ?? ownerEmail,
          displayName: row.display_name,
          businessName: row.business_name,
          timezone: row.timezone
        };
      },
      async listApprovals({ status, limit = 50 }) {
        let query = core
          .from('approvals')
          .select(APPROVAL_COLUMNS)
          .order('created_at', { ascending: false })
          .limit(limit);
        if (status) query = query.eq('status', status);
        const rows = check(await query, 'load approvals') as ApprovalRow[];
        return rows.map(toApproval);
      },
      async countPendingApprovals() {
        const { count, error } = await core
          .from('approvals')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'pending');
        if (error) throw new AppError('UPSTREAM', 'Failed to count approvals', { cause: error });
        return count ?? 0;
      },
      async decideApproval(id, decision, note) {
        // The database guard trigger re-checks state, expiry and that the
        // caller is the owner; the status filter makes double-taps a no-op.
        const result = await core
          .from('approvals')
          .update({ status: decision, decision_note: note })
          .eq('id', id)
          .eq('status', 'pending')
          .select(APPROVAL_COLUMNS)
          .maybeSingle();
        if (result.error) {
          if (result.error.message.includes('expired'))
            throw new AppError('CONFLICT', 'This request has expired.');
          throw new AppError('UPSTREAM', 'Failed to record your decision', { cause: result.error });
        }
        if (!result.data) throw new AppError('CONFLICT', 'This request was already decided.');
        return toApproval(result.data as ApprovalRow);
      },
      async completeApproval(id, outcome, result) {
        const current = check(
          await core.from('approvals').select(APPROVAL_COLUMNS).eq('id', id).single(),
          'load that request'
        ) as ApprovalRow;
        if (current.status !== 'approved') {
          throw new AppError('CONFLICT', `This request is ${current.status}, not waiting to run.`);
        }
        const note = [current.decision_note, result].filter(Boolean).join('\n').slice(0, 2000);
        // The status filter makes a double tap a no-op; the guard trigger checks the transition.
        const updated = await core
          .from('approvals')
          .update({ status: outcome, decision_note: note })
          .eq('id', id)
          .eq('status', 'approved')
          .select(APPROVAL_COLUMNS)
          .maybeSingle();
        if (updated.error) {
          throw new AppError('UPSTREAM', 'Failed to record the result', { cause: updated.error });
        }
        if (!updated.data) throw new AppError('CONFLICT', 'This request was already completed.');
        return toApproval(updated.data as ApprovalRow);
      },
      async listAudit({ domain, limit }) {
        let query = core
          .from('audit_log')
          .select(
            'id, occurred_at, actor_type, actor_id, domain, action, entity_type, entity_id, summary'
          )
          .order('occurred_at', { ascending: false })
          .limit(limit);
        if (domain) query = query.eq('domain', domain);
        const rows = check(await query, 'load the activity log') as {
          id: number;
          occurred_at: string;
          actor_type: AuditEntry['actorType'];
          actor_id: string;
          domain: AuditEntry['domain'];
          action: string;
          entity_type: string | null;
          entity_id: string | null;
          summary: string;
        }[];
        return rows.map((r) => ({
          id: String(r.id),
          occurredAt: r.occurred_at,
          actorType: r.actor_type,
          actorId: r.actor_id,
          domain: r.domain,
          action: r.action,
          entityType: r.entity_type,
          entityId: r.entity_id,
          summary: r.summary
        }));
      }
    }
  };
}

const MEDIA_BUCKET = 'social-media';

function createSupabaseMediaStore(db: SupabaseServerClient): MediaStore {
  const bucket = () => db.storage.from(MEDIA_BUCKET);
  const fail = (error: { message: string }, what: string): never => {
    if (/bucket not found/i.test(error.message)) {
      throw new AppError(
        'INVALID',
        'Your database needs an update. Paste supabase/update.sql into the Supabase SQL Editor and run it once.'
      );
    }
    throw new AppError('UPSTREAM', `Failed to ${what}`, { cause: error });
  };
  return {
    async createUpload(path) {
      const { data, error } = await bucket().createSignedUploadUrl(path);
      if (error || !data) return fail(error ?? { message: 'no data' }, 'prepare the upload');
      return { url: data.signedUrl };
    },
    async signedUrl(path, seconds) {
      const { data, error } = await bucket().createSignedUrl(path, seconds);
      if (error || !data) return fail(error ?? { message: 'no data' }, 'share the file');
      return data.signedUrl;
    },
    async remove(path) {
      const { error } = await bucket().remove([path]);
      if (error) fail(error, 'delete the file');
    }
  };
}

const BACKUP_BUCKET = 'backups';
const BACKUP_NAME = /^kouture-backup-\d{4}-\d{2}-\d{2}(-\d{6})?\.json$/;

function createSupabaseBackupStore(
  db: SupabaseServerClient,
  ownerFolder: () => Promise<string>
): BackupStore {
  const bucket = () => db.storage.from(BACKUP_BUCKET);
  const path = async (name: string) => {
    if (!BACKUP_NAME.test(name)) throw new AppError('INVALID', 'Not a backup file.');
    return `${await ownerFolder()}/${name}`;
  };
  const fail = (error: { message: string }, what: string): never => {
    if (/bucket not found/i.test(error.message)) {
      throw new AppError(
        'INVALID',
        'Your database needs an update. Paste supabase/update.sql into the Supabase SQL Editor and run it once.'
      );
    }
    throw new AppError('UPSTREAM', `Failed to ${what}`, { cause: error });
  };
  return {
    async save(name, json) {
      const { error } = await bucket().upload(await path(name), json, {
        contentType: 'application/json',
        upsert: true
      });
      if (error) fail(error, 'save the backup');
    },
    async list() {
      const { data, error } = await bucket().list(await ownerFolder(), {
        limit: 100,
        sortBy: { column: 'name', order: 'desc' }
      });
      if (error) return fail(error, 'list backups');
      return (data ?? [])
        .filter((f) => BACKUP_NAME.test(f.name))
        .map((f) => ({
          name: f.name,
          createdAt: f.created_at ?? '',
          bytes: typeof f.metadata?.size === 'number' ? f.metadata.size : null
        }));
    },
    async downloadUrl(name) {
      const { data, error } = await bucket().createSignedUrl(await path(name), 300, {
        download: name
      });
      if (error || !data) return fail(error ?? { message: 'no data' }, 'prepare the download');
      return data.signedUrl;
    },
    async remove(name) {
      const { error } = await bucket().remove([await path(name)]);
      if (error) fail(error, 'delete the backup');
    }
  };
}
