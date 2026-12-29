import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AesGcmLinkCookieSealer, AesGcmSecretBox } from './aes-gcm-secret-box';

const key = randomBytes(32);

describe('AesGcmSecretBox', () => {
  const box = new AesGcmSecretBox(key);

  it('round-trips and never contains the plaintext', () => {
    const sealed = box.encrypt('1//refresh-token', 'conn-1:google');
    expect(sealed).not.toContain('refresh');
    expect(box.decrypt(sealed, 'conn-1:google')).toBe('1//refresh-token');
  });

  it('uses a fresh IV each time', () => {
    expect(box.encrypt('x', 'a')).not.toBe(box.encrypt('x', 'a'));
  });

  it('refuses another connection id or provider (AAD), another key, a tampered value', () => {
    const sealed = box.encrypt('token', 'conn-1:google');
    expect(() => box.decrypt(sealed, 'conn-2:google')).toThrow(/./);
    expect(() => box.decrypt(sealed, 'conn-1:cookidoo')).toThrow(/./);
    expect(() =>
      new AesGcmSecretBox(randomBytes(32)).decrypt(sealed, 'conn-1:google'),
    ).toThrow(/./);
    const last = sealed.slice(-1) === 'A' ? 'B' : 'A';
    expect(() =>
      box.decrypt(sealed.slice(0, -1) + last, 'conn-1:google'),
    ).toThrow(/./);
    expect(() => box.decrypt('garbage', 'conn-1:google')).toThrow(/./);
  });

  it('refuses a key that is not 32 bytes', () => {
    expect(() => new AesGcmSecretBox(Buffer.alloc(16))).toThrow(/./);
  });
});

describe('AesGcmLinkCookieSealer', () => {
  const sealer = new AesGcmLinkCookieSealer(key);

  it('round-trips a payload', () => {
    expect(sealer.unseal(sealer.seal({ a: 1 }))).toEqual({ a: 1 });
  });

  it('is under its own key: a refresh-token ciphertext is not a cookie, and the reverse', () => {
    const box = new AesGcmSecretBox(key);
    expect(sealer.unseal(box.encrypt('{"a":1}', 'anything'))).toBeNull();
    expect(() =>
      box.decrypt(
        sealer.seal({ a: 1 }),
        'home-auth/connections/link-cookie/v1',
      ),
    ).toThrow(/./);
  });

  it('returns null for another key, tampering or garbage', () => {
    const sealed = sealer.seal({ a: 1 });
    expect(
      new AesGcmLinkCookieSealer(randomBytes(32)).unseal(sealed),
    ).toBeNull();
    expect(sealer.unseal(sealed.slice(0, -2) + 'zz')).toBeNull();
    expect(sealer.unseal('')).toBeNull();
    expect(sealer.unseal('v1.')).toBeNull();
  });
});
