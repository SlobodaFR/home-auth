import { HttpException, Logger, UnauthorizedException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '../../domain/client/client';
import { hashSecret } from '../../domain/shared/hash';
import { CLIENT_SECRET, connectionHarness } from '../test/connection-harness';

async function setup() {
  const h = await connectionHarness();
  const call = (
    overrides: Partial<{
      clientId: string;
      clientSecret: string;
      familyId: string;
    }> = {},
  ) =>
    h.token.execute({
      clientId: 'app',
      clientSecret: CLIENT_SECRET,
      familyId: 'f1',
      ...overrides,
    });
  return { h, call };
}

async function failure(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(HttpException);
  const http = error as HttpException;
  return {
    status: http.getStatus(),
    code: (http.getResponse() as { code?: string }).code,
    body: JSON.stringify(http.getResponse()),
  };
}

describe('GoogleTokenUseCase', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-29T10:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('gives an access token, its expiry and the connection id', async () => {
    const { h, call } = await setup();
    const connection = await h.seed();

    expect(await call()).toEqual({
      access_token: 'access-1',
      expires_at: '2026-12-29T11:00:00.000Z',
      connection_id: connection.id,
    });
  });

  it('serves from memory until 5 minutes before the end, then refreshes', async () => {
    const { h, call } = await setup();
    await h.seed();

    await call();
    await call();
    expect(h.google.refreshCalls).toBe(1);

    vi.setSystemTime(new Date('2026-12-29T10:56:00Z'));
    expect((await call()).access_token).toBe('access-2');
    expect(h.google.refreshCalls).toBe(2);
  });

  it('does only one refresh at a time per connection', async () => {
    const { h, call } = await setup();
    await h.seed();
    let release!: () => void;
    h.google.gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const calls = Promise.all([call(), call(), call(), call(), call()]);
    release();
    const results = await calls;

    expect(h.google.refreshCalls).toBe(1);
    expect(new Set(results.map((r) => r.access_token)).size).toBe(1);
  });

  describe('errors, in order', () => {
    it('401 for a wrong secret and for an unknown client, with the same answer', async () => {
      const { h, call } = await setup();
      await h.seed();

      await expect(call({ clientSecret: 'nope' })).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      await expect(call({ clientId: 'ghost' })).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('checks credentials before anything else, even with no permission or a disabled provider', async () => {
      const { h, call } = await setup();
      h.google.enabled = false;
      await h.permissions.revoke('app', 'google-calendar.events');

      await expect(call({ clientSecret: 'nope' })).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('403 CONNECTION_FORBIDDEN without the permission', async () => {
      const { h, call } = await setup();
      await h.seed();
      await h.permissions.revoke('app', 'google-calendar.events');

      expect(await failure(call())).toMatchObject({
        status: 403,
        code: 'CONNECTION_FORBIDDEN',
      });
    });

    it('503 CONNECTIONS_DISABLED when the provider is not configured', async () => {
      const { h, call } = await setup();
      h.google.enabled = false;

      expect(await failure(call())).toMatchObject({
        status: 503,
        code: 'CONNECTIONS_DISABLED',
      });
    });

    it('404 NOT_CONNECTED, the same answer, for an unknown family, an unattached one and no connection', async () => {
      const { h, call } = await setup();
      await h.seed();
      const unknown = await failure(call({ familyId: 'ghost' }));
      await h.clients.save(
        Client.create({
          id: 'other',
          name: 'Autre',
          clientSecretHash: await hashSecret(CLIENT_SECRET),
          redirectUris: ['https://other.example.com/cb'],
          logoutWebhookUrl: null,
          createdAt: new Date(),
        }),
      );
      await h.permissions.allow('other', 'google-calendar.events');
      const unattached = await failure(call({ clientId: 'other' }));
      await h.connections.delete([...h.connections.rows.keys()][0]);
      const notLinked = await failure(call());

      for (const result of [unknown, unattached, notLinked]) {
        expect(result).toMatchObject({ status: 404, code: 'NOT_CONNECTED' });
      }
      expect(unknown.body).toBe(unattached.body);
      expect(unknown.body).toBe(notLinked.body);
    });

    it('409 CONNECTION_EXPIRED when Google refuses the token, and the connection becomes expired', async () => {
      const { h, call } = await setup();
      const connection = await h.seed();
      h.google.mode = 'revoked';

      expect(await failure(call())).toMatchObject({
        status: 409,
        code: 'CONNECTION_EXPIRED',
      });
      expect((await h.connections.findById(connection.id))?.status).toBe(
        'expired',
      );

      h.google.mode = 'ok';
      const callsBefore = h.google.refreshCalls;
      expect(await failure(call())).toMatchObject({ status: 409 });
      expect(h.google.refreshCalls).toBe(callsBefore);
    });

    it('502 PROVIDER_UNAVAILABLE changes nothing in the database', async () => {
      const { h, call } = await setup();
      const connection = await h.seed();
      h.google.mode = 'down';

      expect(await failure(call())).toMatchObject({
        status: 502,
        code: 'PROVIDER_UNAVAILABLE',
      });
      expect((await h.connections.findById(connection.id))?.status).toBe(
        'connected',
      );
    });

    it(
      '429 after 120 calls a minute for one client',
      { timeout: 30_000 },
      async () => {
        const { h, call } = await setup();
        await h.seed();

        for (let i = 0; i < 120; i += 1) {
          await call();
        }

        expect(await failure(call())).toMatchObject({ status: 429 });
      },
    );
  });

  describe('a refresh that started before a change', () => {
    async function inFlight(
      h: Awaited<ReturnType<typeof setup>>['h'],
      call: Awaited<ReturnType<typeof setup>>['call'],
    ) {
      let release!: () => void;
      h.google.gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const pending = failure(call());
      await vi.waitFor(() => expect(h.google.refreshCalls).toBe(1));
      return {
        pending,
        release: () => {
          h.google.gate = null;
          release();
        },
      };
    }

    it('after a delete returns nothing and writes nothing', async () => {
      const { h, call } = await setup();
      const connection = await h.seed();
      const run = await inFlight(h, call);

      await h.connections.delete(connection.id);
      run.release();

      expect(await run.pending).toMatchObject({ status: 404 });
      // Not cached: a new connection under that id would not be served the old token.
      await h.connections.replace(connection);
      expect((await call()).access_token).toBe('access-2');
    });

    it('after a relink never returns a token for the new connection under the old id', async () => {
      const { h, call } = await setup();
      const old = await h.seed();
      const run = await inFlight(h, call);

      const fresh = await h.seed('f1', 'REFRESH-SECRET-NEW');
      expect(fresh.id).not.toBe(old.id);
      run.release();

      // 502, not 404: the account is connected, the caller keeps its copy and retries.
      expect(await run.pending).toMatchObject({
        status: 502,
        code: 'PROVIDER_UNAVAILABLE',
      });
      const next = await call();
      expect(next.connection_id).toBe(fresh.id);
      expect(next.access_token).toBe('access-2');
    });

    it('after a dissolution of the family returns nothing', async () => {
      const { h, call } = await setup();
      await h.seed();
      const run = await inFlight(h, call);

      await h.disposal.revokeForFamily('f1');
      for (const connection of await h.connections.findAllByFamily(
        'f1',
        'google',
      )) {
        await h.connections.delete(connection.id);
      }
      await h.families.delete('f1');
      run.release();

      expect(await run.pending).toMatchObject({ status: 404 });
    });

    it('does not mark expired a connection that was replaced meanwhile', async () => {
      const { h, call } = await setup();
      await h.seed();
      h.google.mode = 'revoked';
      const run = await inFlight(h, call);

      const fresh = await h.seed('f1', 'REFRESH-SECRET-NEW');
      run.release();

      expect(await run.pending).toMatchObject({ status: 502 });
      expect((await h.connections.findById(fresh.id))?.status).toBe(
        'connected',
      );
    });
  });

  it('never exposes the refresh token: not in a response, an error, a log', async () => {
    const { h, call } = await setup();
    const connection = await h.seed('f1', 'REFRESH-SECRET-0');
    const logs: string[] = [];
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
      vi.spyOn(Logger.prototype, level).mockImplementation((...args) => {
        logs.push(JSON.stringify(args));
      });
    }

    const ok = JSON.stringify(await call());
    h.google.mode = 'revoked';
    h.google.expiresIn = 3600;
    vi.setSystemTime(new Date('2026-12-29T12:00:00Z'));
    const expired = (await failure(call())).body;
    const stored = (await h.connections.findById(connection.id))
      ?.encryptedSecret;
    await h.unlink.execute('owner');

    for (const text of [ok, expired, stored ?? '', ...logs]) {
      expect(text).not.toContain('REFRESH-SECRET');
    }
    expect(stored).toBeDefined();
  });
});
