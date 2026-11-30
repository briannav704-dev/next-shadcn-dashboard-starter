import 'server-only';

import { createClient } from '@supabase/supabase-js';

import { readEnv } from '@/server/env';
import { AppError } from '@/server/errors';

// The timer's side of scheduled posting. There's no signed-in owner here, so it
// calls only the three scheduler functions, with the anon key and the app's
// scheduler secret; the database checks the secret and returns nothing else.

export type DuePost = {
  id: string;
  itemId: string;
  mediaUrl: string;
  mediaKind: 'image' | 'video';
  media: { url: string; kind: 'image' | 'video' }[];
  caption: string | null;
  tokenPlatform: 'meta' | 'instagram' | null;
  tokenCiphertext: string | null;
  tokenExpiresAt: string | null;
  instagramId: string | null;
};

type DueRow = {
  id: string;
  item_id: string;
  media_url: string;
  media_kind: DuePost['mediaKind'];
  media: DuePost['media'] | null;
  caption: string | null;
  token_platform: DuePost['tokenPlatform'];
  token_ciphertext: string | null;
  token_expires_at: string | null;
  instagram_id: string | null;
};

export function createSchedulerRepository(secret: string) {
  const env = readEnv();
  if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    throw new AppError('UNAUTHENTICATED', 'Supabase is not configured.');
  }
  const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  }).schema('kouture');
  const fail = (error: unknown, what: string): never => {
    throw new AppError('UPSTREAM', `Failed to ${what}`, { cause: error });
  };
  return {
    async claimDue(): Promise<DuePost[]> {
      const { data, error } = await db.rpc('scheduler_claim', { p_secret: secret });
      if (error) fail(error, 'check for due posts');
      return ((data ?? []) as DueRow[]).map((r) => ({
        id: r.id,
        itemId: r.item_id,
        mediaUrl: r.media_url,
        mediaKind: r.media_kind,
        // Posts scheduled before carousels carry only the single media link.
        media: r.media?.length ? r.media : [{ url: r.media_url, kind: r.media_kind }],
        caption: r.caption,
        tokenPlatform: r.token_platform,
        tokenCiphertext: r.token_ciphertext,
        tokenExpiresAt: r.token_expires_at,
        instagramId: r.instagram_id
      }));
    },
    async finish(
      id: string,
      result: { ok: true; postUrl: string | null } | { ok: false; error: string }
    ) {
      const { error } = await db.rpc('scheduler_finish', {
        p_secret: secret,
        p_id: id,
        p_ok: result.ok,
        p_post_url: result.ok ? result.postUrl : null,
        p_error: result.ok ? null : result.error
      });
      if (error) fail(error, 'record the scheduled post');
    },
    async saveToken(ciphertext: string, expiresAt: string) {
      const { error } = await db.rpc('scheduler_save_token', {
        p_secret: secret,
        p_ciphertext: ciphertext,
        p_expires_at: expiresAt
      });
      if (error) fail(error, 'save the renewed Instagram token');
    }
  };
}
