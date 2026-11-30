import { timingSafeEqual } from 'node:crypto';

import { type NextRequest, NextResponse } from 'next/server';

import { TIKTOK_STATE_COOKIE } from '@/features/social/server/tiktok';
import { connectTikTok } from '@/features/social/server/sync';
import { getOwnerSession } from '@/server/session';

export const dynamic = 'force-dynamic';

function sameState(a: string | undefined, b: string | null): boolean {
  if (!a || !b || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

export async function GET(request: NextRequest) {
  const { origin, searchParams } = request.nextUrl;
  const back = (status: string) => {
    const response = NextResponse.redirect(`${origin}/kouture/social?social=${status}`);
    response.cookies.delete({ name: TIKTOK_STATE_COOKIE, path: '/api/social/tiktok' });
    return response;
  };

  const session = await getOwnerSession();
  if (!session) return NextResponse.redirect(`${origin}/login`);
  if (!sameState(request.cookies.get(TIKTOK_STATE_COOKIE)?.value, searchParams.get('state'))) {
    return back('expired');
  }
  const code = searchParams.get('code');
  if (!code) return back('cancelled');

  try {
    const result = await connectTikTok(session, code, `${origin}/api/social/tiktok/callback`);
    return back(result.status === 'synced' && result.problems.length > 0 ? 'partial' : 'connected');
  } catch (error) {
    console.error('[tiktok connect]', error);
    return back('failed');
  }
}
