import { describe, expect, it } from 'vitest';
import { validateEnv } from '../config/validate-env';
import { loadConnectionsConfig } from './connections-config';

const KEY = 'a'.repeat(64);
const SECRET_VALUE = 'sup3r-secret-value';

describe('loadConnectionsConfig', () => {
  it('is all absent: Google disabled, nothing thrown', () => {
    expect(loadConnectionsConfig({})).toEqual({
      encryptionKey: null,
      google: null,
    });
  });

  it('counts empty values as absent (the 1Password fields may exist and be empty)', () => {
    expect(
      loadConnectionsConfig({
        CONNECTIONS_ENCRYPTION_KEY: '',
        GOOGLE_CLIENT_ID: '',
        GOOGLE_CLIENT_SECRET: '',
      }).google,
    ).toBeNull();
  });

  it('enables Google with the three variables', () => {
    const config = loadConnectionsConfig({
      CONNECTIONS_ENCRYPTION_KEY: KEY,
      GOOGLE_CLIENT_ID: 'id',
      GOOGLE_CLIENT_SECRET: 'secret',
    });
    expect(config.encryptionKey?.length).toBe(32);
    expect(config.google).toMatchObject({
      clientId: 'id',
      authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      revokeUrl: 'https://oauth2.googleapis.com/revoke',
    });
  });

  it.each([
    [
      'only the client id',
      { GOOGLE_CLIENT_ID: 'id', CONNECTIONS_ENCRYPTION_KEY: KEY },
    ],
    [
      'only the client secret',
      { GOOGLE_CLIENT_SECRET: 'x', CONNECTIONS_ENCRYPTION_KEY: KEY },
    ],
    [
      'Google without the key',
      { GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'x' },
    ],
    ['a short key', { CONNECTIONS_ENCRYPTION_KEY: 'abcd' }],
    [
      'a key that is not hexadecimal',
      { CONNECTIONS_ENCRYPTION_KEY: 'z'.repeat(64) },
    ],
  ])('refuses to start with %s', (_name, env) => {
    expect(() => loadConnectionsConfig(env)).toThrow(/./);
  });

  it('never puts a configured value in an error message', () => {
    for (const env of [
      { CONNECTIONS_ENCRYPTION_KEY: SECRET_VALUE },
      { GOOGLE_CLIENT_ID: SECRET_VALUE },
      { GOOGLE_CLIENT_SECRET: SECRET_VALUE },
      {
        NODE_ENV: 'production',
        GOOGLE_OAUTH_TOKEN_URL: `https://${SECRET_VALUE}.test`,
      },
    ]) {
      const message = (() => {
        try {
          loadConnectionsConfig(env);
          return null;
        } catch (error) {
          return (error as Error).message;
        }
      })();
      expect(message).not.toBeNull();
      expect(message).not.toContain(SECRET_VALUE);
    }
  });

  it('accepts local endpoint overrides outside production and refuses them in production', () => {
    const env = {
      CONNECTIONS_ENCRYPTION_KEY: KEY,
      GOOGLE_CLIENT_ID: 'id',
      GOOGLE_CLIENT_SECRET: 'secret',
      GOOGLE_OAUTH_AUTH_URL: 'http://localhost:4010/o/oauth2/v2/auth',
      GOOGLE_OAUTH_TOKEN_URL: 'http://localhost:4010/token',
      GOOGLE_OAUTH_REVOKE_URL: 'http://localhost:4010/revoke',
    };
    expect(loadConnectionsConfig(env).google?.tokenUrl).toBe(
      'http://localhost:4010/token',
    );
    expect(() =>
      loadConnectionsConfig({ ...env, NODE_ENV: 'production' }),
    ).toThrow(/production/);
    // even when Google itself is not configured
    expect(() =>
      loadConnectionsConfig({
        NODE_ENV: 'production',
        GOOGLE_OAUTH_TOKEN_URL: 'https://x.test',
      }),
    ).toThrow(/production/);
  });

  it('rejects an override that is not an http(s) URL', () => {
    expect(() =>
      loadConnectionsConfig({ GOOGLE_OAUTH_TOKEN_URL: 'file:///etc/passwd' }),
    ).toThrow(/./);
    expect(() =>
      loadConnectionsConfig({ GOOGLE_OAUTH_TOKEN_URL: 'nope' }),
    ).toThrow(/./);
  });
});

describe('validateEnv with connections', () => {
  const production = {
    NODE_ENV: 'production',
    AUTH_BASE_URL: 'https://auth.example.test',
    FRONTEND_URL: 'https://auth.example.test',
    PSEUDONYM_SECRET: 'p'.repeat(40),
  };

  it('starts normally in production when nothing is configured (the first state of production)', () => {
    expect(() => validateEnv(production)).not.toThrow(/./);
    expect(() =>
      validateEnv({
        ...production,
        CONNECTIONS_ENCRYPTION_KEY: '',
        GOOGLE_CLIENT_ID: '',
        GOOGLE_CLIENT_SECRET: '',
      }),
    ).not.toThrow(/./);
  });

  it('refuses a partial configuration, in production and outside', () => {
    expect(() =>
      validateEnv({ ...production, GOOGLE_CLIENT_ID: 'id' }),
    ).toThrow(/./);
    expect(() => validateEnv({ GOOGLE_CLIENT_ID: 'id' })).toThrow(/./);
  });
});
