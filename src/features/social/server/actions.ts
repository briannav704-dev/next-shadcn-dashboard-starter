'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { type ActionResult, runAction } from '@/server/action-result';
import { requireOwnerAction } from '@/server/session';

import { type SocialSyncResult, disconnectMeta, syncSocialForOwner } from './sync';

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

export async function disconnectMetaAction(): Promise<ActionResult> {
  return runAction(z.undefined(), undefined, async () => {
    const session = await requireOwnerAction();
    await disconnectMeta(session);
    refresh();
    return undefined;
  });
}
