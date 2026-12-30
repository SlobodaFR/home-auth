import { describe, expect, it, vi } from 'vitest';
import {
  CookidooInvalidCredentials,
  CookidooSessionRefused,
  CookidooUnavailable,
} from '../../domain/connection/cookidoo-connector';
import {
  DisabledCookidooConnector,
  HttpCookidooConnector,
} from './http-cookidoo-connector';

const settings = { url: 'http://connector.test:8000', secret: 'shared-secret' };
const localization = {
  countryCode: 'fr',
  language: 'fr-FR',
  url: 'https://cookidoo.fr/foundation/fr-FR',
};
const session = { cookies: [{ name: 's', value: 'v1' }], localization };

const json = (status: number, body: unknown) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function connectorWith(fn: typeof fetch) {
  return new HttpCookidooConnector(settings, fn);
}

describe('HttpCookidooConnector.login', () => {
  it('posts the French credentials with the shared secret and returns the session', async () => {
    const fn = vi.fn<typeof fetch>().mockResolvedValue(
      json(200, {
        status: 'success',
        cookiesJson: [{ name: 's' }],
        localization,
      }),
    );

    const result = await connectorWith(fn).login('parent@example.com', 'pw');

    expect(result).toEqual({ cookies: [{ name: 's' }], localization });
    const [url, init] = fn.mock.calls[0];
    expect(url).toBe('http://connector.test:8000/login');
    expect(init?.method).toBe('POST');
    expect(init?.redirect).toBe('manual');
    expect(init?.headers).toMatchObject({
      'X-Internal-Secret': 'shared-secret',
    });
    expect(JSON.parse(init?.body as string)).toEqual({
      email: 'parent@example.com',
      password: 'pw',
      countryCode: 'fr',
      language: 'fr-FR',
    });
  });

  it('invalid_credentials is the only verdict on the password', async () => {
    const wrong = connectorWith(
      vi.fn<typeof fetch>().mockResolvedValue(
        json(200, {
          status: 'error',
          code: 'invalid_credentials',
          message: 'x',
        }),
      ),
    );

    await expect(wrong.login('a', 'b')).rejects.toBeInstanceOf(
      CookidooInvalidCredentials,
    );
  });

  it.each([
    [
      'code unavailable',
      json(200, { status: 'error', code: 'unavailable', message: 'x' }),
    ],
    ['an error without a code', json(200, { status: 'error', message: 'x' })],
    ['an unknown code', json(200, { status: 'error', code: 'wrong_password' })],
    [
      'an HTTP error',
      json(500, { status: 'error', code: 'invalid_credentials' }),
    ],
    ['a wrong shared secret', json(401, { detail: 'Invalid internal secret' })],
    ['a body that is not JSON', json(200, '<html>')],
    [
      'a success without cookies',
      json(200, { status: 'success', localization }),
    ],
    [
      'cookies that are not objects',
      json(200, { status: 'success', cookiesJson: ['x'], localization }),
    ],
    [
      'a localization of the wrong shape',
      json(200, {
        status: 'success',
        cookiesJson: [],
        localization: { countryCode: 'fr' },
      }),
    ],
    [
      'too many cookies',
      json(200, {
        status: 'success',
        cookiesJson: Array.from({ length: 101 }, () => ({})),
        localization,
      }),
    ],
    ['a body over 1 MB', json(200, `{"pad":"${'x'.repeat(1024 * 1024)}"}`)],
  ])('is unavailable on %s', async (_name, response) => {
    const connector = connectorWith(
      vi.fn<typeof fetch>().mockResolvedValue(response),
    );

    await expect(connector.login('a', 'b')).rejects.toBeInstanceOf(
      CookidooUnavailable,
    );
  });

  it('is unavailable when the network fails or times out, and says nothing of it', async () => {
    const connector = connectorWith(
      vi
        .fn<typeof fetch>()
        .mockRejectedValue(new Error('connect ECONNREFUSED pw-secret')),
    );

    const error = await connector
      .login('a', 'pw-secret')
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(CookidooUnavailable);
    expect(
      JSON.stringify(error) + String((error as Error).message),
    ).not.toContain('pw-secret');
  });

  it('never repeats a connector text in its error', async () => {
    const connector = connectorWith(
      vi.fn<typeof fetch>().mockResolvedValue(
        json(200, {
          status: 'error',
          code: 'invalid_credentials',
          message: 'LEAK-TEXT',
        }),
      ),
    );

    const error = await connector.login('a', 'b').catch((e: unknown) => e);

    expect(String((error as Error).message)).not.toContain('LEAK-TEXT');
  });
});

describe('HttpCookidooConnector.call', () => {
  it('posts the session, the method and the params; returns data and renewed cookies', async () => {
    const fn = vi.fn<typeof fetch>().mockResolvedValue(
      json(200, {
        data: { recipes: [] },
        refreshedCookiesJson: [{ name: 's', value: 'v2' }],
      }),
    );

    const result = await connectorWith(fn).call(session, 'search_recipes', {
      query: 'tarte',
    });

    expect(result).toEqual({
      data: { recipes: [] },
      refreshedCookies: [{ name: 's', value: 'v2' }],
    });
    const [url, init] = fn.mock.calls[0];
    expect(url).toBe('http://connector.test:8000/call');
    expect(JSON.parse(init?.body as string)).toEqual({
      cookiesJson: session.cookies,
      localization,
      method: 'search_recipes',
      params: { query: 'tarte' },
    });
  });

  it('has no refreshed cookies when the connector sends none', async () => {
    const connector = connectorWith(
      vi.fn<typeof fetch>().mockResolvedValue(json(200, { data: [] })),
    );

    expect(await connector.call(session, 'list_custom_recipes', {})).toEqual({
      data: [],
    });
  });

  it('401 is a refused session', async () => {
    const connector = connectorWith(
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          json(401, { detail: 'Session Cookidoo expiree: LEAK' }),
        ),
    );

    await expect(
      connector.call(session, 'list_custom_recipes', {}),
    ).rejects.toBeInstanceOf(CookidooSessionRefused);
  });

  it.each([
    ['a 502', json(502, { detail: 'LEAK' })],
    ['a 400', json(400, { detail: 'LEAK' })],
    ['an answer without data', json(200, {})],
    [
      'renewed cookies of the wrong shape',
      json(200, { data: [], refreshedCookiesJson: 'x' }),
    ],
    ['a body that is not JSON', json(200, 'nope')],
  ])('is unavailable on %s', async (_name, response) => {
    const connector = connectorWith(
      vi.fn<typeof fetch>().mockResolvedValue(response),
    );

    await expect(
      connector.call(session, 'list_custom_recipes', {}),
    ).rejects.toBeInstanceOf(CookidooUnavailable);
  });
});

describe('DisabledCookidooConnector', () => {
  it('is not enabled', () => {
    expect(new DisabledCookidooConnector().enabled).toBe(false);
  });
});
