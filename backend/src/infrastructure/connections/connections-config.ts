export interface GoogleEndpoints {
  authUrl: string;
  tokenUrl: string;
  revokeUrl: string;
}

export interface ConnectionsConfig {
  /** null when CONNECTIONS_ENCRYPTION_KEY is absent (then no provider can be configured). */
  encryptionKey: Buffer | null;
  google: ({ clientId: string; clientSecret: string } & GoogleEndpoints) | null;
  /** The Cookidoo connector container: null when neither variable is set. */
  cookidoo: { url: string; secret: string } | null;
}

export const GOOGLE_DEFAULT_ENDPOINTS: GoogleEndpoints = {
  authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  revokeUrl: 'https://oauth2.googleapis.com/revoke',
};

const OVERRIDES = {
  authUrl: 'GOOGLE_OAUTH_AUTH_URL',
  tokenUrl: 'GOOGLE_OAUTH_TOKEN_URL',
  revokeUrl: 'GOOGLE_OAUTH_REVOKE_URL',
} as const;

function value(env: Record<string, unknown>, name: string): string {
  const raw = env[name];
  return typeof raw === 'string' ? raw.trim() : '';
}

function endpointOverride(
  env: Record<string, unknown>,
  production: boolean,
  key: keyof GoogleEndpoints,
): string {
  const name = OVERRIDES[key];
  const override = value(env, name);
  if (!override) {
    return GOOGLE_DEFAULT_ENDPOINTS[key];
  }
  if (production) {
    throw new Error(
      `${name} is for local tests only and is refused in production`,
    );
  }
  try {
    const url = new URL(override);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error('protocol');
    }
  } catch {
    throw new Error(`${name} must be an http(s) URL`);
  }
  return override;
}

/**
 * Reads and validates the connections configuration; throws on anything inconsistent so the
 * service refuses to start. All variables of a provider absent (or empty) means the provider is
 * disabled and the service starts normally. Never put a value in an error message.
 */
export function loadConnectionsConfig(
  env: Record<string, unknown>,
): ConnectionsConfig {
  const production = env.NODE_ENV === 'production';
  const keyHex = value(env, 'CONNECTIONS_ENCRYPTION_KEY');
  if (keyHex && !/^[0-9a-fA-F]{64}$/.test(keyHex)) {
    throw new Error(
      'CONNECTIONS_ENCRYPTION_KEY must be 64 hexadecimal characters (openssl rand -hex 32)',
    );
  }
  const encryptionKey = keyHex ? Buffer.from(keyHex, 'hex') : null;

  const clientId = value(env, 'GOOGLE_CLIENT_ID');
  const clientSecret = value(env, 'GOOGLE_CLIENT_SECRET');
  // Overrides are checked first: refused in production even when Google is not configured.
  const endpoints: GoogleEndpoints = {
    authUrl: endpointOverride(env, production, 'authUrl'),
    tokenUrl: endpointOverride(env, production, 'tokenUrl'),
    revokeUrl: endpointOverride(env, production, 'revokeUrl'),
  };
  const cookidoo = loadCookidoo(env, encryptionKey);
  if (!clientId && !clientSecret) {
    return { encryptionKey, google: null, cookidoo };
  }
  if (!clientId || !clientSecret) {
    throw new Error(
      'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set together, or both left empty',
    );
  }
  if (!encryptionKey) {
    throw new Error('The Google connection needs CONNECTIONS_ENCRYPTION_KEY');
  }
  return {
    encryptionKey,
    google: { clientId, clientSecret, ...endpoints },
    cookidoo,
  };
}

/** Both variables or none; the connector keeps a password at rest, so the key is mandatory. */
function loadCookidoo(
  env: Record<string, unknown>,
  encryptionKey: Buffer | null,
): ConnectionsConfig['cookidoo'] {
  const url = value(env, 'COOKIDOO_CONNECTOR_URL');
  const secret = value(env, 'COOKIDOO_CONNECTOR_SECRET');
  if (!url && !secret) {
    return null;
  }
  if (!url || !secret) {
    throw new Error(
      'COOKIDOO_CONNECTOR_URL and COOKIDOO_CONNECTOR_SECRET must be set together, or both left empty',
    );
  }
  if (!encryptionKey) {
    throw new Error('The Cookidoo connection needs CONNECTIONS_ENCRYPTION_KEY');
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('protocol');
    }
  } catch {
    throw new Error('COOKIDOO_CONNECTOR_URL must be an http(s) URL');
  }
  return { url: url.replace(/\/+$/, ''), secret };
}
