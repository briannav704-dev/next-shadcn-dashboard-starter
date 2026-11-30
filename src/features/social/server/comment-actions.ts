'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { assertUnderDailyCap, draftCommentReplies } from '@/features/team/server/brain';
import { type ActionResult, runAction } from '@/server/action-result';
import { aiEnabled } from '@/server/ai';
import { AppError } from '@/server/errors';
import { requireOwnerAction } from '@/server/session';

import { replyToComment } from './meta';
import { instagramConnection, syncInstagramComments } from './sync';

const DRAFT_BATCH = 15;

function refresh() {
  revalidatePath('/kouture/social');
  revalidatePath('/kouture/team');
}

const commentId = z.string().min(1).max(64);

export async function refreshCommentsAction(): Promise<ActionResult<{ added: number }>> {
  return runAction(z.undefined(), undefined, async () => {
    const session = await requireOwnerAction();
    const added = session.mode === 'demo' ? 0 : await syncInstagramComments(session);
    refresh();
    return { added };
  });
}

/** Linda drafts replies for the comments still waiting. */
export async function draftRepliesAction(): Promise<ActionResult<{ drafted: number }>> {
  return runAction(z.undefined(), undefined, async () => {
    if (!aiEnabled()) throw new AppError('INVALID', 'Linda needs the AI brain to draft replies.');
    const session = await requireOwnerAction();
    await assertUnderDailyCap(session, new Date());
    const { entities } = session.repos;
    const open = await entities('kouture.social_comments').list({
      eq: { status: 'new' },
      order: [{ field: 'commentedAt', ascending: false }],
      limit: DRAFT_BATCH
    });
    if (open.length === 0) return { drafted: 0 };
    const posts = await entities('kouture.social_posts').list({ eq: { platform: 'instagram' } });
    const captionOf = new Map(posts.map((p) => [p.externalId, p.caption]));
    const drafts = await draftCommentReplies(
      session,
      open.map((c) => ({
        id: c.id,
        username: c.username,
        body: c.body,
        postCaption: captionOf.get(c.postExternalId) ?? null
      }))
    );
    for (const [id, draft] of drafts) {
      await entities('kouture.social_comments').update(id, { draft, status: 'drafted' });
    }
    refresh();
    return { drafted: drafts.size };
  });
}

const replySchema = z.object({
  commentId,
  message: z.string().trim().min(1, 'Write a reply first.').max(2200, 'That’s too long.')
});

/** The owner's own tap: sends the reply on Instagram. */
export async function sendReplyAction(input: z.infer<typeof replySchema>): Promise<ActionResult> {
  return runAction(replySchema, input, async ({ commentId: id, message }) => {
    const session = await requireOwnerAction();
    const comments = session.repos.entities('kouture.social_comments');
    const comment = await comments.get(id);
    if (comment.status === 'replied')
      throw new AppError('CONFLICT', 'You already replied to this.');
    if (session.mode !== 'demo') {
      const connection = await instagramConnection(session);
      if (!connection)
        throw new AppError('INVALID', 'Connect Instagram on the Social planner first.');
      await replyToComment(comment.externalId, message, connection.auth);
    }
    await comments.update(id, {
      draft: message,
      status: 'replied',
      repliedAt: new Date().toISOString()
    });
    refresh();
    return undefined;
  });
}

export async function ignoreCommentAction(input: { commentId: string }): Promise<ActionResult> {
  return runAction(z.object({ commentId }), input, async ({ commentId: id }) => {
    const session = await requireOwnerAction();
    await session.repos.entities('kouture.social_comments').update(id, { status: 'ignored' });
    refresh();
    return undefined;
  });
}
