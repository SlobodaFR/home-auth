import { ForbiddenException, Logger, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GoogleGrant } from '../../domain/connection/google-oauth';
import { AesGcmLinkCookieSealer } from '../../infrastructure/connections/aes-gcm-secret-box';
import {
  ConnectionHarness,
  connectionHarness,
} from '../test/connection-harness';
import { DissolveFamilyUseCase } from '../family/admin-families.use-cases';

/** Starts a link as `userId`, as the browser would: returns the cookie and Google's `state`. */
async function startLink(h: ConnectionHarness, userId = 'owner') {
  const { url, cookie } = await h.start.execute(userId);
  return { cookie, state: new URL(url).searchParams.get('state') as string };
}

const back = (
  link: { cookie: string; state: string },
  overrides: Partial<
    Parameters<ConnectionHarness['complete']['execute']>[0]
  > = {},
) => ({
  sessionUserId: 'owner',
  cookie: link.cookie,
  code: 'code-1',
  state: link.state,
  error: undefined,
  ...overrides,
});

describe('linking Google', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-29T10:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('start', () => {
    it('gives Google an authorization URL carrying a state and a PKCE challenge', async () => {
      const h = await connectionHarness();

      const { url, cookie } = await h.start.execute('adult');

      const params = new URL(url).searchParams;
      expect(params.get('state')).toBeTruthy();
      expect(params.get('cc')).toBeTruthy();
      expect(cookie).not.toContain(params.get('state') as string);
    });

    it('is for an owner or an adult: 403 for a child, 404 outside a family', async () => {
      const h = await connectionHarness();

      await expect(h.start.execute('child')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(h.start.execute('outsider')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('503 CONNECTIONS_DISABLED when Google is not configured', async () => {
      const h = await connectionHarness();
      h.google.enabled = false;

      await expect(h.start.execute('owner')).rejects.toMatchObject({
        status: 503,
      });
    });
  });

  describe('return', () => {
    it('stores an encrypted connection for the family and answers ok', async () => {
      const h = await connectionHarness();
      const link = await startLink(h);

      expect(await h.complete.execute(back(link))).toBe('ok');

      const stored = await h.connections.findByFamily('f1', 'google');
      expect(stored?.status).toBe('connected');
      expect(stored?.encryptedSecret).not.toContain('REFRESH-SECRET-1');
      expect(
        h.secretBox.decrypt(stored!.encryptedSecret, `${stored!.id}:google`),
      ).toBe('REFRESH-SECRET-1');
    });

    it('relinking replaces the connection and changes its id', async () => {
      const h = await connectionHarness();
      await h.complete.execute(back(await startLink(h)));
      const first = await h.connections.findByFamily('f1', 'google');

      expect(
        await h.complete.execute(
          back(await startLink(h, 'adult'), { sessionUserId: 'adult' }),
        ),
      ).toBe('ok');

      const second = await h.connections.findByFamily('f1', 'google');
      expect(second?.id).not.toBe(first?.id);
      expect(h.connections.rows.size).toBe(1);
    });

    describe.each([
      [
        'a forged cookie (sealed with another key)',
        async (h: ConnectionHarness) => {
          const link = await startLink(h);
          const forged = new AesGcmLinkCookieSealer(randomBytes(32)).seal({
            jti: 'x',
            state: link.state,
            verifier: 'v',
            userId: 'owner',
            familyId: 'f1',
            exp: Date.now() + 60_000,
          });
          return back({ cookie: forged, state: link.state });
        },
      ],
      [
        'a cookie made of garbage',
        async (h: ConnectionHarness) =>
          back({ cookie: 'v1.AAAA', state: (await startLink(h)).state }),
      ],
      [
        'a tampered cookie',
        async (h: ConnectionHarness) => {
          const link = await startLink(h);
          const flipped =
            link.cookie.slice(0, -2) +
            (link.cookie.endsWith('AA') ? 'BB' : 'AA');
          return back({ cookie: flipped, state: link.state });
        },
      ],
      [
        'no cookie',
        async (h: ConnectionHarness) =>
          back(
            { cookie: 'x', state: (await startLink(h)).state },
            { cookie: undefined },
          ),
      ],
      [
        'a wrong state',
        async (h: ConnectionHarness) =>
          back(await startLink(h), { state: 'other' }),
      ],
      [
        "another user's session",
        async (h: ConnectionHarness) =>
          back(await startLink(h), { sessionUserId: 'adult' }),
      ],
      [
        'no session',
        async (h: ConnectionHarness) =>
          back(await startLink(h), { sessionUserId: null }),
      ],
      [
        'Google answering an error (access denied)',
        async (h: ConnectionHarness) =>
          back(await startLink(h), { error: 'access_denied', code: undefined }),
      ],
    ])('refuses %s', (_name, prepare) => {
      it('answers failed, calls Google for nothing and keeps the previous connection', async () => {
        const h = await connectionHarness();
        const previous = await h.seed();
        const input = await prepare(h);

        expect(await h.complete.execute(input)).toBe('failed');

        expect(h.google.exchanges).toBe(0);
        expect((await h.connections.findByFamily('f1', 'google'))?.id).toBe(
          previous.id,
        );
      });
    });

    it('refuses a replay of the same return', async () => {
      const h = await connectionHarness();
      const link = await startLink(h);
      expect(await h.complete.execute(back(link))).toBe('ok');
      const afterFirst = await h.connections.findByFamily('f1', 'google');

      expect(await h.complete.execute(back(link))).toBe('failed');

      expect(h.google.exchanges).toBe(1);
      expect((await h.connections.findByFamily('f1', 'google'))?.id).toBe(
        afterFirst?.id,
      );
    });

    it('refuses an expired cookie', async () => {
      const h = await connectionHarness();
      const link = await startLink(h);

      vi.setSystemTime(new Date('2026-12-29T10:10:01Z'));

      expect(await h.complete.execute(back(link))).toBe('failed');
      expect(h.google.exchanges).toBe(0);
    });

    it('refuses a member removed between start and return', async () => {
      const h = await connectionHarness();
      const link = await startLink(h, 'adult');
      await h.families.removeMember('f1', 'adult');

      expect(
        await h.complete.execute(back(link, { sessionUserId: 'adult' })),
      ).toBe('failed');
      expect(h.connections.rows.size).toBe(0);
    });

    it('refuses a member demoted to child between start and return', async () => {
      const h = await connectionHarness();
      const link = await startLink(h, 'adult');
      await h.families.setRole('f1', 'adult', 'child');

      expect(
        await h.complete.execute(back(link, { sessionUserId: 'adult' })),
      ).toBe('failed');
      expect(h.connections.rows.size).toBe(0);
    });

    it('refuses a member removed while the code is being exchanged', async () => {
      const h = await connectionHarness();
      const link = await startLink(h, 'adult');
      const exchange = h.google.exchangeCode.bind(
        h.google,
      ) as () => Promise<GoogleGrant>;
      vi.spyOn(h.google, 'exchangeCode').mockImplementation(async () => {
        await h.families.removeMember('f1', 'adult');
        return exchange();
      });

      expect(
        await h.complete.execute(back(link, { sessionUserId: 'adult' })),
      ).toBe('failed');
      expect(h.connections.rows.size).toBe(0);
    });

    it('fails when a scope is missing, writing nothing and keeping the previous connection', async () => {
      const h = await connectionHarness();
      const previous = await h.seed();
      h.google.scopesGranted = h.google.scopesGranted.slice(0, 1);

      expect(await h.complete.execute(back(await startLink(h)))).toBe('failed');

      expect((await h.connections.findByFamily('f1', 'google'))?.id).toBe(
        previous.id,
      );
      expect(h.google.revoked).toEqual([]);
    });

    it('fails without a refresh token, keeping the previous connection', async () => {
      const h = await connectionHarness();
      const previous = await h.seed();
      h.google.refreshTokenIssued = null;

      expect(await h.complete.execute(back(await startLink(h)))).toBe('failed');

      expect((await h.connections.findByFamily('f1', 'google'))?.id).toBe(
        previous.id,
      );
    });

    it('fails when Google is down, keeping the previous connection', async () => {
      const h = await connectionHarness();
      const previous = await h.seed();
      h.google.mode = 'down';

      expect(await h.complete.execute(back(await startLink(h)))).toBe('failed');

      expect((await h.connections.findByFamily('f1', 'google'))?.id).toBe(
        previous.id,
      );
    });
  });
});

describe('unlinking and dissolving', () => {
  it('unlink revokes at Google, then deletes; an adult may, a child may not', async () => {
    const h = await connectionHarness();
    await h.seed('f1', 'REFRESH-SECRET-0');

    await expect(h.unlink.execute('child')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await h.unlink.execute('adult');

    expect(h.google.revoked).toEqual(['REFRESH-SECRET-0']);
    expect(h.connections.rows.size).toBe(0);
    await h.unlink.execute('adult');
  });

  it('unlink answers 503 and deletes nothing when the provider is not configured', async () => {
    const h = await connectionHarness();
    await h.seed();
    h.google.enabled = false;

    await expect(h.unlink.execute('owner')).rejects.toMatchObject({
      status: 503,
    });
    expect(h.connections.rows.size).toBe(1);
  });

  it('unlink still deletes when the revocation fails', async () => {
    const h = await connectionHarness();
    await h.seed();
    vi.spyOn(h.google, 'revoke').mockRejectedValue(new Error('network'));
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    await h.unlink.execute('owner');

    expect(h.connections.rows.size).toBe(0);
  });

  it('dissolving a family revokes at Google first, then deletes; it completes when Google is down', async () => {
    const h = await connectionHarness();
    await h.seed('f1', 'REFRESH-SECRET-0');
    const order: string[] = [];
    vi.spyOn(h.google, 'revoke').mockImplementation(() => {
      order.push(`revoke(rows=${h.connections.rows.size.toString()})`);
      return Promise.reject(new Error('down'));
    });
    const deleteFamily = h.families.delete.bind(h.families) as (
      id: string,
    ) => Promise<void>;
    vi.spyOn(h.families, 'delete').mockImplementation(async (id) => {
      order.push('delete-family');
      await deleteFamily(id);
    });
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const dissolve = new DissolveFamilyUseCase(
      h.families,
      h.revocation,
      h.disposal,
    );

    await dissolve.execute('f1');

    expect(order).toEqual(['revoke(rows=1)', 'delete-family']);
    expect(await h.families.findById('f1')).toBeNull();
  });

  it('lists the statuses, disabled when the provider is not configured', async () => {
    const h = await connectionHarness();
    const cookidoo = { provider: 'cookidoo', status: 'disconnected' };
    expect(await h.list.execute('child')).toEqual([
      { provider: 'google', status: 'disconnected' },
      cookidoo,
    ]);
    await h.seed();
    expect(await h.list.execute('child')).toEqual([
      { provider: 'google', status: 'connected' },
      cookidoo,
    ]);
    await h.connections.markExpired([...h.connections.rows.keys()][0]);
    expect(await h.list.execute('adult')).toEqual([
      { provider: 'google', status: 'expired' },
      cookidoo,
    ]);
    h.google.enabled = false;
    h.cookidoo.enabled = false;
    expect(await h.list.execute('owner')).toEqual([
      { provider: 'google', status: 'disabled' },
      { provider: 'cookidoo', status: 'disabled' },
    ]);
    await expect(h.list.execute('outsider')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
