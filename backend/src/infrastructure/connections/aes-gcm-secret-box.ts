import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from 'node:crypto';
import {
  LinkCookieSealer,
  SecretBox,
} from '../../domain/connection/secret-box';

const IV_BYTES = 12;
const TAG_BYTES = 16;
const VERSION = 'v1';
const COOKIE_CONTEXT = 'home-auth/connections/link-cookie/v1';

function seal(key: Buffer, plaintext: string, aad: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const body = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  return `${VERSION}.${Buffer.concat([iv, body, cipher.getAuthTag()]).toString('base64url')}`;
}

function open(key: Buffer, sealed: string, aad: string): string {
  const [version, encoded, ...rest] = sealed.split('.');
  if (version !== VERSION || !encoded || rest.length > 0) {
    throw new Error('Unsupported sealed value');
  }
  const raw = Buffer.from(encoded, 'base64url');
  if (raw.length < IV_BYTES + TAG_BYTES) {
    throw new Error('Sealed value too short');
  }
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key,
    raw.subarray(0, IV_BYTES),
    { authTagLength: TAG_BYTES },
  );
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(raw.subarray(raw.length - TAG_BYTES));
  return Buffer.concat([
    decipher.update(raw.subarray(IV_BYTES, raw.length - TAG_BYTES)),
    decipher.final(),
  ]).toString('utf8');
}

/** AES-256-GCM with CONNECTIONS_ENCRYPTION_KEY itself: refresh tokens at rest. */
export class AesGcmSecretBox extends SecretBox {
  constructor(private readonly key: Buffer) {
    super();
    if (key.length !== 32) {
      throw new Error('The encryption key must be 32 bytes');
    }
  }

  encrypt(plaintext: string, aad: string): string {
    return seal(this.key, plaintext, aad);
  }

  decrypt(sealed: string, aad: string): string {
    return open(this.key, sealed, aad);
  }
}

/**
 * The linking cookie is sealed under a key derived with HKDF from the same master key, with a
 * context of its own: what one use produces can never be accepted for the other.
 */
export class AesGcmLinkCookieSealer extends LinkCookieSealer {
  private readonly key: Buffer;

  constructor(masterKey: Buffer) {
    super();
    this.key = Buffer.from(
      hkdfSync('sha256', masterKey, Buffer.alloc(0), COOKIE_CONTEXT, 32),
    );
  }

  seal(payload: object): string {
    return seal(this.key, JSON.stringify(payload), COOKIE_CONTEXT);
  }

  unseal(value: string): unknown {
    try {
      return JSON.parse(open(this.key, value, COOKIE_CONTEXT)) as unknown;
    } catch {
      return null;
    }
  }
}

const NOT_CONFIGURED = 'CONNECTIONS_ENCRYPTION_KEY is not configured';

/** No key configured: the service starts, nothing can be sealed or opened. */
export class UnconfiguredSecretBox extends SecretBox {
  encrypt(): string {
    throw new Error(NOT_CONFIGURED);
  }
  decrypt(): string {
    throw new Error(NOT_CONFIGURED);
  }
}

export class UnconfiguredLinkCookieSealer extends LinkCookieSealer {
  seal(): string {
    throw new Error(NOT_CONFIGURED);
  }
  unseal(): unknown {
    return null;
  }
}
