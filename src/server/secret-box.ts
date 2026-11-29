import 'server-only';

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

import { AppError } from '@/server/errors';

// Encrypts third-party access tokens before they're stored. The key is derived
// from a server-only secret, so a copy of the database alone can't use them.

const VERSION = 'v1';

function key(secret: string, purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, 'kouture-life-os', purpose, 32));
}

export function seal(plaintext: string, secret: string, purpose: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(secret, purpose), iv);
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [VERSION, iv, cipher.getAuthTag(), body]
    .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
    .join('.');
}

export function open(sealed: string, secret: string, purpose: string): string {
  const [version, iv, tag, body] = sealed.split('.');
  if (version !== VERSION || !iv || !tag || !body) {
    throw new AppError('INVALID', 'The saved connection is unreadable. Please reconnect.');
  }
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      key(secret, purpose),
      Buffer.from(iv, 'base64url')
    );
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(body, 'base64url')),
      decipher.final()
    ]).toString('utf8');
  } catch {
    // Usually the app secret changed since the connection was made.
    throw new AppError(
      'INVALID',
      'The saved connection no longer matches your app settings. Please reconnect.'
    );
  }
}
