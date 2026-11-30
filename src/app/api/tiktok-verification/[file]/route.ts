// TikTok proves site ownership by fetching /tiktok<token>.txt and expecting
// "tiktok-developers-site-verification=<token>". Answering from the file name
// means a new token from TikTok needs no code change. Letters and digits only.
const FILE = /^tiktok([A-Za-z0-9]{8,64})\.txt$/;

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const match = FILE.exec(file);
  if (!match) return new Response('Not found', { status: 404 });
  return new Response(`tiktok-developers-site-verification=${match[1]}`, {
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=300' }
  });
}
