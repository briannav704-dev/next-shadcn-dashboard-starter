import { randomBytes } from 'node:crypto';

import { type NextRequest, NextResponse } from 'next/server';

import {
  INSTAGRAM_STATE_COOKIE,
  instagramAuthorizeUrl
} from '@/features/social/server/instagram-login';
import { instagramApp } from '@/features/social/server/sync';
import { getOwnerSession } from '@/server/session';

export const dynamic = 'force-dynamic';

/** Sends the owner to Instagram to approve read access to her professional account. */
export async function GET(request: NextRequest) {
  const { origin } = request.nextUrl;
  const session = await getOwnerSession();
  if (!session) return NextResponse.redirect(`${origin}/login`);
  const app = instagramApp();
  if (!app) return NextResponse.redirect(`${origin}/kouture/social?social=not_set_up`);

  const state = randomBytes(24).toString('base64url');
  const response = NextResponse.redirect(
    instagramAuthorizeUrl(app, `${origin}/api/social/instagram/callback`, state)
  );
  response.cookies.set(INSTAGRAM_STATE_COOKIE, state, {
    httpOnly: true,
    secure: origin.startsWith('https://'),
    sameSite: 'lax',
    maxAge: 600,
    path: '/api/social/instagram'
  });
  return response;
}
