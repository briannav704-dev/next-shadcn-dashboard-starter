import { NextResponse } from 'next/server';

import { backupName, buildBackup } from '@/server/backup';
import { getOwnerSession } from '@/server/session';

// Owner-only: a fresh copy of all her data, or one of the saved weekly copies.
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const session = await getOwnerSession();
  if (!session) return new Response('Sign in required', { status: 401 });
  const name = new URL(request.url).searchParams.get('name');

  if (name) {
    const url = await session.repos.backups.downloadUrl(name);
    if (url.startsWith('https://')) return NextResponse.redirect(url);
    // The preview keeps its copies in memory: rebuild one for download.
  }
  const now = new Date();
  return new Response(await buildBackup(session, now), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="${name ?? backupName(session, now)}"`,
      'cache-control': 'no-store'
    }
  });
}
