import { timingSafeEqual } from 'node:crypto';

import { type NextRequest, NextResponse } from 'next/server';

import { META_STATE_COOKIE } from '@/features/social/server/meta';
import { connectMeta } from '@/features/social/server/sync';
import { isAppError } from '@/server/errors';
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
    response.cookies.delete({ name: META_STATE_COOKIE, path: '/api/social/meta' });
    return response;
  };

  const session = await getOwnerSession();
  if (!session) return NextResponse.redirect(`${origin}/login`);
  if (!sameState(request.cookies.get(META_STATE_COOKIE)?.value, searchParams.get('state'))) {
    return back('expired');
  }
  const code = searchParams.get('code');
  if (!code) return back('cancelled');

  try {
    const result = await connectMeta(session, code, `${origin}/api/social/meta/callback`);
    return back(result.status === 'synced' && result.problems.length > 0 ? 'partial' : 'connected');
  } catch (error) {
    console.error('[meta connect]', error);
    if (isAppError(error) && error.message.includes('No Facebook Page')) return back('no_page');
    return back('failed');
  }
}
