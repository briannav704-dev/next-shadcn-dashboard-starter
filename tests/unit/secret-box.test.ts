import { describe, expect, it } from 'vitest';

import { open, seal } from '@/server/secret-box';

const SECRET = '0123456789abcdef0123456789abcdef';

describe('secret box', () => {
  it('round-trips and never stores the plaintext', () => {
    const sealed = seal('EAAB-page-token', SECRET, 'meta-page-token');
    expect(sealed).not.toContain('EAAB');
    expect(open(sealed, SECRET, 'meta-page-token')).toBe('EAAB-page-token');
    expect(seal('x', SECRET, 'p')).not.toBe(seal('x', SECRET, 'p'));
  });

  it('refuses a different secret, purpose or a tampered value', () => {
    const sealed = seal('token', SECRET, 'meta-page-token');
    expect(() => open(sealed, 'f'.repeat(32), 'meta-page-token')).toThrow(/reconnect/i);
    expect(() => open(sealed, SECRET, 'other')).toThrow(/reconnect/i);
    expect(() => open(`${sealed.slice(0, -2)}AA`, SECRET, 'meta-page-token')).toThrow();
    expect(() => open('garbage', SECRET, 'meta-page-token')).toThrow(/reconnect/i);
  });
});
