import { randomBytes } from 'node:crypto';

import { type NextRequest, NextResponse } from 'next/server';

import { TIKTOK_STATE_COOKIE, tiktokAuthorizeUrl } from '@/features/social/server/tiktok';
import { tiktokApp } from '@/features/social/server/sync';
import { getOwnerSession } from '@/server/session';

export const dynamic = 'force-dynamic';

/** Sends the owner to TikTok to approve the connection. */
export async function GET(request: NextRequest) {
  const { origin } = request.nextUrl;
  const session = await getOwnerSession();
  if (!session) return NextResponse.redirect(`${origin}/login`);
  const app = tiktokApp();
  if (!app) return NextResponse.redirect(`${origin}/kouture/social?social=not_set_up`);

  const state = randomBytes(24).toString('base64url');
  const response = NextResponse.redirect(
    tiktokAuthorizeUrl(app, `${origin}/api/social/tiktok/callback`, state)
  );
  response.cookies.set(TIKTOK_STATE_COOKIE, state, {
    httpOnly: true,
    secure: origin.startsWith('https://'),
    sameSite: 'lax',
    maxAge: 600,
    path: '/api/social/tiktok'
  });
  return response;
}
