'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { type ActionResult, runAction } from '@/server/action-result';
import { requireOwnerAction } from '@/server/session';

import {
  type SocialSyncResult,
  disconnectSocial,
  saveInstagramToken,
  syncSocialForOwner
} from './sync';

function refresh() {
  revalidatePath('/kouture/social');
  revalidatePath('/kouture/team');
}

export async function syncSocialAction(): Promise<ActionResult<SocialSyncResult>> {
  return runAction(z.undefined(), undefined, async () => {
    const session = await requireOwnerAction();
    const result = await syncSocialForOwner(session, { force: true });
    refresh();
    return result;
  });
}

export async function disconnectSocialAction(): Promise<ActionResult> {
  return runAction(z.undefined(), undefined, async () => {
    const session = await requireOwnerAction();
    await disconnectSocial(session);
    refresh();
    return undefined;
  });
}

const tokenSchema = z.object({
  token: z
    .string()
    .trim()
    .min(20, 'That doesn’t look like a whole token. Copy it again.')
    .max(2000, 'That’s too long to be a token.')
    .regex(/^[A-Za-z0-9_.|-]+$/, 'Paste only the token, with no spaces or quotes.'),
  instagramAccountId: z
    .string()
    .trim()
    .regex(/^(\d{5,30})?$/, 'The Instagram account ID is numbers only.')
    .optional()
});

/** Saves an Instagram token copied from the Meta dashboard, then pulls the first stats. */
export async function saveInstagramTokenAction(
  input: z.infer<typeof tokenSchema>
): Promise<ActionResult<SocialSyncResult>> {
  return runAction(tokenSchema, input, async ({ token, instagramAccountId }) => {
    const session = await requireOwnerAction();
    const result = await saveInstagramToken(session, token, instagramAccountId || null);
    refresh();
    return result;
  });
}
