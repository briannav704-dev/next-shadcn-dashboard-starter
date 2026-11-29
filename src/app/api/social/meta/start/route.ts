import { randomBytes } from 'node:crypto';

import { type NextRequest, NextResponse } from 'next/server';

import { META_STATE_COOKIE, authorizeUrl } from '@/features/social/server/meta';
import { metaApp } from '@/features/social/server/sync';
import { getOwnerSession } from '@/server/session';

export const dynamic = 'force-dynamic';

/** Sends the owner to Facebook to approve read-only access to her Page and Instagram. */
export async function GET(request: NextRequest) {
  const { origin } = request.nextUrl;
  const session = await getOwnerSession();
  if (!session) return NextResponse.redirect(`${origin}/login`);
  const app = metaApp();
  if (!app) return NextResponse.redirect(`${origin}/kouture/social?social=not_set_up`);

  const state = randomBytes(24).toString('base64url');
  const response = NextResponse.redirect(
    authorizeUrl(app, `${origin}/api/social/meta/callback`, state)
  );
  response.cookies.set(META_STATE_COOKIE, state, {
    httpOnly: true,
    secure: origin.startsWith('https://'),
    sameSite: 'lax',
    maxAge: 600,
    path: '/api/social/meta'
  });
  return response;
}
