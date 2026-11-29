import { NextResponse } from 'next/server';

import { publishDuePosts } from '@/features/social/server/scheduler';

export const dynamic = 'force-dynamic';
// Each due post may wait for Instagram to process a video.
export const maxDuration = 60;

// Pinged every five minutes by pg_cron. Public on purpose: it only publishes
// posts the owner already scheduled and that are due, and the database hands
// them over only for the app's derived scheduler secret.
async function run() {
  try {
    const result = await publishDuePosts();
    return NextResponse.json(result);
  } catch (error) {
    console.error('[cron publish]', error);
    return NextResponse.json({ error: 'failed' }, { status: 500 });
  }
}

export const GET = run;
export const POST = run;
