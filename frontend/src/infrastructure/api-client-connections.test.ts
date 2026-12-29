import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiClient } from './api-client';

function respond(status: number, body?: unknown) {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  globalThis.fetch = fetchMock;
  return fetchMock;
}

function lastCall(fetchMock: ReturnType<typeof respond>) {
  const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return { path, init };
}

describe('apiClient connections', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reads the statuses with the session cookie', async () => {
    const fetchMock = respond(200, [
      { provider: 'google', status: 'connected' },
    ]);

    expect(await apiClient.fetchConnections()).toEqual([
      { provider: 'google', status: 'connected' },
    ]);

    const { path, init } = lastCall(fetchMock);
    expect(path).toBe('/connections');
    expect(init.credentials).toBe('include');
  });

  it('starts the Google link and returns the consent url', async () => {
    const fetchMock = respond(200, { url: 'https://accounts.example/auth' });

    expect(await apiClient.startGoogleLink()).toBe(
      'https://accounts.example/auth',
    );

    const { path, init } = lastCall(fetchMock);
    expect(path).toBe('/connections/google/start');
    expect(init.method).toBe('POST');
  });

  it('unlinks Google', async () => {
    const fetchMock = respond(204);

    await apiClient.unlinkGoogle();

    const { path, init } = lastCall(fetchMock);
    expect(path).toBe('/connections/google');
    expect(init.method).toBe('DELETE');
  });

  it('reads only my own connection status', async () => {
    const fetchMock = respond(200, [{ provider: 'google', status: 'expired' }]);

    expect(await apiClient.fetchMyConnections()).toEqual([
      { provider: 'google', status: 'expired' },
    ]);

    const { path, init } = lastCall(fetchMock);
    expect(path).toBe('/connections/mine');
    expect(init.credentials).toBe('include');
  });

  it('starts my personal Google link and returns the consent url', async () => {
    const fetchMock = respond(200, { url: 'https://accounts.example/mine' });

    expect(await apiClient.startMyGoogleLink()).toBe(
      'https://accounts.example/mine',
    );

    const { path, init } = lastCall(fetchMock);
    expect(path).toBe('/connections/google/mine/start');
    expect(init.method).toBe('POST');
  });

  it('unlinks my personal Google account', async () => {
    const fetchMock = respond(204);

    await apiClient.unlinkMyGoogle();

    const { path, init } = lastCall(fetchMock);
    expect(path).toBe('/connections/google/mine');
    expect(init.method).toBe('DELETE');
  });

  it('surfaces a refusal with its status', async () => {
    respond(503, { message: 'off', code: 'CONNECTIONS_DISABLED' });

    await expect(apiClient.startGoogleLink()).rejects.toMatchObject({
      status: 503,
    });
    await expect(apiClient.startGoogleLink()).rejects.toBeInstanceOf(ApiError);
  });

  it('lists the capabilities of a client with an encoded id', async () => {
    const fetchMock = respond(200, ['google-calendar.events']);

    expect(await apiClient.fetchClientConnections('a/b')).toEqual([
      'google-calendar.events',
    ]);

    expect(lastCall(fetchMock).path).toBe('/admin/clients/a%2Fb/connections');
  });

  it.each([
    ['allowClientConnection', 'PUT'],
    ['revokeClientConnection', 'DELETE'],
  ] as const)('%s uses %s on the capability path', async (method, verb) => {
    const fetchMock = respond(204);

    await apiClient[method]('a/b', 'google-calendar.events');

    const { path, init } = lastCall(fetchMock);
    expect(path).toBe(
      '/admin/clients/a%2Fb/connections/google-calendar.events',
    );
    expect(init.method).toBe(verb);
  });
});
