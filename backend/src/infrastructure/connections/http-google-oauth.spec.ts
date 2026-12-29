import { describe, expect, it, vi } from 'vitest';
import {
  GOOGLE_SCOPES,
  ProviderGrantRevoked,
  ProviderUnavailable,
} from '../../domain/connection/google-oauth';
import { GOOGLE_DEFAULT_ENDPOINTS } from './connections-config';
import { DisabledGoogleOAuth, HttpGoogleOAuth } from './http-google-oauth';

const settings = {
  ...GOOGLE_DEFAULT_ENDPOINTS,
  clientId: 'cid',
  clientSecret: 'csecret',
  redirectUri: 'https://auth.example.test/connections/google/callback',
};

function json(status: number, body: unknown) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const tokenBody = {
  access_token: 'at-1',
  expires_in: 3599,
  token_type: 'Bearer',
  scope: GOOGLE_SCOPES.join(' '),
};

function clientWith(fn: typeof fetch) {
  return new HttpGoogleOAuth(settings, fn);
}

describe('HttpGoogleOAuth', () => {
  it('builds the authorization URL: both scopes, offline access, consent, PKCE S256, state', () => {
    const url = new URL(
      clientWith(vi.fn<typeof fetch>()).authorizationUrl({
        state: 's1',
        codeChallenge: 'cc1',
      }),
    );

    expect(`${url.origin}${url.pathname}`).toBe(settings.authUrl);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'cid',
      redirect_uri: settings.redirectUri,
      response_type: 'code',
      scope:
        'https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events',
      state: 's1',
      code_challenge: 'cc1',
      code_challenge_method: 'S256',
      access_type: 'offline',
      prompt: 'consent select_account',
    });
  });

  it('exchanges a code: form body, no redirect following, a timeout, a parsed grant', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(json(200, { ...tokenBody, refresh_token: 'rt-1' }));

    const grant = await clientWith(fetchMock).exchangeCode({
      code: 'c',
      codeVerifier: 'v',
    });

    expect(grant).toEqual({
      accessToken: 'at-1',
      expiresInSeconds: 3599,
      scopes: [...GOOGLE_SCOPES],
      refreshToken: 'rt-1',
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(settings.tokenUrl);
    expect(init?.redirect).toBe('manual');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    const form = new URLSearchParams(init?.body as string);
    expect(Object.fromEntries(form)).toMatchObject({
      grant_type: 'authorization_code',
      code: 'c',
      code_verifier: 'v',
      client_id: 'cid',
      client_secret: 'csecret',
      redirect_uri: settings.redirectUri,
    });
  });

  it('a grant without refresh token has null', async () => {
    const grant = await clientWith(
      vi.fn<typeof fetch>().mockResolvedValue(json(200, tokenBody)),
    ).exchangeCode({ code: 'c', codeVerifier: 'v' });
    expect(grant.refreshToken).toBeNull();
  });

  it('refreshes: invalid_grant is a revoked grant, anything else unavailable', async () => {
    const ok = clientWith(
      vi.fn<typeof fetch>().mockResolvedValue(json(200, tokenBody)),
    );
    expect(await ok.refresh('rt')).toMatchObject({
      accessToken: 'at-1',
      expiresInSeconds: 3599,
    });

    const revoked = clientWith(
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(json(400, { error: 'invalid_grant' })),
    );
    await expect(revoked.refresh('rt')).rejects.toBeInstanceOf(
      ProviderGrantRevoked,
    );

    for (const response of [
      json(400, { error: 'invalid_request' }),
      json(401, { error: 'invalid_client' }),
      json(500, 'oops'),
      json(503, ''),
      new Response(null, {
        status: 302,
        headers: { Location: 'https://evil.test' },
      }),
    ]) {
      await expect(
        clientWith(vi.fn<typeof fetch>().mockResolvedValue(response)).refresh(
          'rt',
        ),
      ).rejects.toBeInstanceOf(ProviderUnavailable);
    }
  });

  it.each([
    ['no access token', { expires_in: 3600 }],
    ['an empty access token', { access_token: '', expires_in: 3600 }],
    ['a non numeric expiry', { access_token: 'a', expires_in: '3600' }],
    ['a negative expiry', { access_token: 'a', expires_in: -1 }],
    ['an absurd expiry', { access_token: 'a', expires_in: 10 ** 9 }],
    [
      'a token type that is not bearer',
      { access_token: 'a', expires_in: 3600, token_type: 'mac' },
    ],
    ['an array', [1, 2]],
    ['not JSON', 'html'],
  ])('answers unavailable for %s (shape checked)', async (_name, body) => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(json(200, body));
    await expect(clientWith(fetchMock).refresh('rt')).rejects.toBeInstanceOf(
      ProviderUnavailable,
    );
  });

  it('answers unavailable on a network error or a timeout', async () => {
    const down = clientWith(
      vi.fn<typeof fetch>().mockRejectedValue(new TypeError('fetch failed')),
    );
    await expect(down.refresh('rt')).rejects.toBeInstanceOf(
      ProviderUnavailable,
    );
    const slow = clientWith(
      vi
        .fn<typeof fetch>()
        .mockRejectedValue(new DOMException('timeout', 'TimeoutError')),
    );
    await expect(
      slow.exchangeCode({ code: 'c', codeVerifier: 'v' }),
    ).rejects.toBeInstanceOf(ProviderUnavailable);
  });

  it('never leaks the Google body, a token or the secret in an error', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      json(500, {
        error: 'boom',
        refresh_token: 'LEAK-ME',
        detail: 'csecret',
      }),
    );
    const error = await clientWith(fetchMock)
      .refresh('REFRESH-IN-REQUEST')
      .catch((e: unknown) => e as Error);

    const text = `${(error as Error).message} ${(error as Error).stack ?? ''}`;
    for (const secret of ['LEAK-ME', 'csecret', 'REFRESH-IN-REQUEST', 'boom']) {
      expect(text).not.toContain(secret);
    }
  });

  it('revokes with the token in the form body and never throws', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(json(200, {}));
    await clientWith(fetchMock).revoke('rt-1');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(settings.revokeUrl);
    expect(new URLSearchParams(init?.body as string).get('token')).toBe('rt-1');

    await expect(
      clientWith(
        vi.fn<typeof fetch>().mockRejectedValue(new Error('x')),
      ).revoke('rt'),
    ).resolves.toBeUndefined();
  });

  it('the disabled client is not enabled and cannot be used', async () => {
    const disabled = new DisabledGoogleOAuth();
    expect(disabled.enabled).toBe(false);
    await expect(disabled.refresh()).rejects.toBeInstanceOf(
      ProviderUnavailable,
    );
  });
});
