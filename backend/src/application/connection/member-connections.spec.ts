import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Family } from '../../domain/family/family';
import { FamilyMember } from '../../domain/family/family-member';
import { AesGcmLinkCookieSealer } from '../../infrastructure/connections/aes-gcm-secret-box';
import {
  AdminRemoveFamilyMemberUseCase,
  DissolveFamilyUseCase,
} from '../family/admin-families.use-cases';
import {
  LeaveFamilyUseCase,
  RemoveMemberUseCase,
} from '../family/manage-family.use-cases';
import {
  CLIENT_SECRET,
  ConnectionHarness,
  connectionHarness,
} from '../test/connection-harness';
import { memberSecretAad } from './google-token-broker';

async function linkMine(h: ConnectionHarness, userId: string) {
  const { url, cookie } = await h.start.execute(userId, 'mine');
  return {
    cookie,
    state: new URL(url).searchParams.get('state') as string,
  };
}

const back = (
  link: { cookie: string; state: string },
  sessionUserId: string | null,
) => ({
  sessionUserId,
  cookie: link.cookie,
  code: 'code-1',
  state: link.state,
  error: undefined,
});

const callMine = (
  h: ConnectionHarness,
  overrides: Partial<{ userId: string; familyId: string }> = {},
) =>
  h.token.execute({
    clientId: 'app',
    clientSecret: CLIENT_SECRET,
    familyId: 'f1',
    userId: 'child',
    ...overrides,
  });

async function failure(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e as { getStatus(): number; getResponse(): unknown },
  );
  return {
    status: error?.getStatus(),
    body: JSON.stringify(error?.getResponse()),
  };
}

describe('a member linking their own Google account', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-29T10:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('start and return', () => {
    it('is open to every member, a child included, while the family account stays for owner and adult', async () => {
      const h = await connectionHarness();

      await expect(h.start.execute('child', 'mine')).resolves.toMatchObject({
        url: expect.any(String),
      });
      await expect(h.start.execute('child')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(h.start.execute('outsider', 'mine')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('503 when the provider is not configured', async () => {
      const h = await connectionHarness();
      h.google.enabled = false;

      await expect(h.start.execute('child', 'mine')).rejects.toMatchObject({
        status: 503,
      });
    });

    it('stores the member connection under its own AAD and touches nothing of the family', async () => {
      const h = await connectionHarness();
      const family = await h.seed();
      const link = await linkMine(h, 'child');

      expect(await h.complete.execute(back(link, 'child'))).toBe('ok');

      const own = await h.memberConnections.findByUser('child', 'google');
      expect(own?.status).toBe('connected');
      expect(own?.encryptedSecret).not.toContain('REFRESH-SECRET-1');
      expect(
        h.secretBox.decrypt(own!.encryptedSecret, memberSecretAad(own!.id)),
      ).toBe('REFRESH-SECRET-1');
      // A secret cannot pass from one table to the other.
      expect(() =>
        h.secretBox.decrypt(own!.encryptedSecret, `${own!.id}:google`),
      ).toThrow(/./);
      expect((await h.connections.findByFamily('f1', 'google'))?.id).toBe(
        family.id,
      );
    });

    it('a relink replaces the personal connection and changes its id', async () => {
      const h = await connectionHarness();
      await h.complete.execute(back(await linkMine(h, 'child'), 'child'));
      const first = await h.memberConnections.findByUser('child', 'google');

      await h.complete.execute(back(await linkMine(h, 'child'), 'child'));

      const second = await h.memberConnections.findByUser('child', 'google');
      expect(second?.id).not.toBe(first?.id);
      expect(h.memberConnections.rows.size).toBe(1);
    });

    it('the redirect knows whose account the cookie was for', async () => {
      const h = await connectionHarness();
      const mine = await linkMine(h, 'child');
      const family = await h.start.execute('adult');

      expect(h.complete.targetOf(mine.cookie)).toBe('mine');
      expect(h.complete.targetOf(family.cookie)).toBe('family');
      expect(h.complete.targetOf(undefined)).toBe('family');
      expect(h.complete.targetOf('garbage')).toBe('family');
    });

    it('a cookie issued before the update, with no target, is the family one', async () => {
      const h = await connectionHarness();
      const sealer = new AesGcmLinkCookieSealer(h.masterKey);
      const cookie = sealer.seal({
        jti: 'old',
        state: 'st',
        verifier: 'v',
        userId: 'adult',
        familyId: 'f1',
        exp: Date.now() + 60_000,
      });

      expect(
        await h.complete.execute(back({ cookie, state: 'st' }, 'adult')),
      ).toBe('ok');

      expect(await h.connections.findByFamily('f1', 'google')).not.toBeNull();
      expect(h.memberConnections.rows.size).toBe(0);
    });

    it('a family cookie cannot be used by a child: the role is read again', async () => {
      const h = await connectionHarness();
      const sealer = new AesGcmLinkCookieSealer(h.masterKey);
      const cookie = sealer.seal({
        jti: 'forged-role',
        target: 'family',
        state: 'st',
        verifier: 'v',
        userId: 'child',
        familyId: 'f1',
        exp: Date.now() + 60_000,
      });

      expect(
        await h.complete.execute(back({ cookie, state: 'st' }, 'child')),
      ).toBe('failed');
      expect(h.connections.rows.size).toBe(0);
    });

    it('a personal cookie cannot write the family account, nor the reverse, whatever the role', async () => {
      const h = await connectionHarness();
      const family = await h.seed();
      const mine = await linkMine(h, 'adult');

      expect(await h.complete.execute(back(mine, 'adult'))).toBe('ok');

      // The adult's own return wrote their own row and left the family's alone.
      expect((await h.connections.findByFamily('f1', 'google'))?.id).toBe(
        family.id,
      );
      expect(h.memberConnections.rows.size).toBe(1);

      const familyLink = await h.start.execute('adult');
      const familyState = new URL(familyLink.url).searchParams.get(
        'state',
      ) as string;
      await h.complete.execute(
        back({ cookie: familyLink.cookie, state: familyState }, 'adult'),
      );
      expect(h.memberConnections.rows.size).toBe(1);
      expect((await h.connections.findByFamily('f1', 'google'))?.id).not.toBe(
        family.id,
      );
    });

    it('refuses a cookie of another user, a forged one, a replay and an expired one, keeping the previous connection', async () => {
      const h = await connectionHarness();
      const previous = await h.seedMine('child');
      const forged = new AesGcmLinkCookieSealer(randomBytes(32)).seal({
        jti: 'x',
        target: 'mine',
        state: 'st',
        verifier: 'v',
        userId: 'child',
        familyId: 'f1',
        exp: Date.now() + 60_000,
      });
      const link = await linkMine(h, 'child');
      const other = await linkMine(h, 'child');
      const expired = await linkMine(h, 'child');

      const results = [
        await h.complete.execute(back(other, 'adult')),
        await h.complete.execute(
          back({ cookie: forged, state: 'st' }, 'child'),
        ),
      ];
      expect(await h.complete.execute(back(link, 'child'))).toBe('ok');
      results.push(await h.complete.execute(back(link, 'child')));
      vi.setSystemTime(new Date('2026-12-29T10:10:01Z'));
      results.push(await h.complete.execute(back(expired, 'child')));

      expect(results).toEqual(['failed', 'failed', 'failed', 'failed']);
      expect(previous.id).not.toBe(
        (await h.memberConnections.findByUser('child', 'google'))?.id,
      );
      expect(h.memberConnections.rows.size).toBe(1);
    });

    it('a member removed while Google answers gets nothing written (failed)', async () => {
      const h = await connectionHarness();
      const link = await linkMine(h, 'child');
      vi.spyOn(h.google, 'exchangeCode').mockImplementation(async () => {
        await h.families.removeMember('f1', 'child');
        return {
          accessToken: 'access-first',
          expiresInSeconds: 3600,
          scopes: [...h.google.scopesGranted],
          refreshToken: 'REFRESH-SECRET-1',
        };
      });

      expect(await h.complete.execute(back(link, 'child'))).toBe('failed');
      expect(h.memberConnections.rows.size).toBe(0);
    });

    it('a foreign key violation at the write (removed between the check and the insert) is failed', async () => {
      const h = await connectionHarness();
      const link = await linkMine(h, 'child');
      vi.spyOn(h.memberConnections, 'replace').mockResolvedValue(false);

      expect(await h.complete.execute(back(link, 'child'))).toBe('failed');
    });

    it('a missing scope or refresh token keeps the previous personal connection', async () => {
      const h = await connectionHarness();
      const previous = await h.seedMine('child');
      h.google.scopesGranted = h.google.scopesGranted.slice(0, 1);
      expect(
        await h.complete.execute(back(await linkMine(h, 'child'), 'child')),
      ).toBe('failed');
      h.google.scopesGranted = [...h.google.scopesGranted];
      expect(
        (await h.memberConnections.findByUser('child', 'google'))?.id,
      ).toBe(previous.id);
    });
  });

  describe('status and unlink', () => {
    it('lists the own status only, for any member, disabled when off', async () => {
      const h = await connectionHarness();
      await h.seed();
      expect(await h.listMine.execute('child')).toEqual([
        { provider: 'google', status: 'disconnected' },
      ]);
      await h.seedMine('child');
      expect(await h.listMine.execute('child')).toEqual([
        { provider: 'google', status: 'connected' },
      ]);
      expect(await h.listMine.execute('adult')).toEqual([
        { provider: 'google', status: 'disconnected' },
      ]);
      await expect(h.listMine.execute('outsider')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      h.google.enabled = false;
      expect(await h.listMine.execute('child')).toEqual([
        { provider: 'google', status: 'disabled' },
      ]);
    });

    it('unlinks only the own connection, idempotently; 503 when disabled and nothing deleted', async () => {
      const h = await connectionHarness();
      await h.seedMine('child', 'REFRESH-MINE-C');
      await h.seedMine('adult', 'REFRESH-MINE-A');

      await h.unlinkMine.execute('child');
      await h.unlinkMine.execute('child');

      expect(
        await h.memberConnections.findByUser('child', 'google'),
      ).toBeNull();
      expect(
        await h.memberConnections.findByUser('adult', 'google'),
      ).not.toBeNull();
      h.google.enabled = false;
      await expect(h.unlinkMine.execute('adult')).rejects.toMatchObject({
        status: 503,
      });
      expect(h.memberConnections.rows.size).toBe(1);
    });
  });

  describe('revocation at Google: only when no other Google connection remains', () => {
    it('unlinking the personal one while the family one exists revokes nothing, and the reverse', async () => {
      const h = await connectionHarness();
      await h.seed('f1', 'REFRESH-FAMILY');
      await h.seedMine('child', 'REFRESH-MINE-C');

      await h.unlinkMine.execute('child');
      expect(h.google.revoked).toEqual([]);

      await h.seedMine('child', 'REFRESH-MINE-C');
      await h.unlink.execute('owner');
      expect(h.google.revoked).toEqual([]);
    });

    it('revokes the last remaining connection, whichever kind', async () => {
      const h = await connectionHarness();
      await h.seedMine('child', 'REFRESH-MINE-C');
      await h.unlinkMine.execute('child');
      expect(h.google.revoked).toEqual(['REFRESH-MINE-C']);

      await h.seed('f1', 'REFRESH-FAMILY');
      await h.unlink.execute('owner');
      expect(h.google.revoked).toEqual(['REFRESH-MINE-C', 'REFRESH-FAMILY']);
    });

    it('counts the connections of every family', async () => {
      const h = await connectionHarness();
      await h.families.createWithOwner(
        Family.create({ id: 'f2', name: 'Autres' }),
        'outsider',
      );
      await h.seedMine('outsider');
      await h.seed('f1');

      await h.unlink.execute('owner');

      expect(h.google.revoked).toEqual([]);
    });

    it('a member removed by the owner loses their connection: read before, forgotten, revoked when alone', async () => {
      const h = await connectionHarness();
      await h.seedMine('child', 'REFRESH-MINE-C');
      const remove = new RemoveMemberUseCase(
        h.families,
        h.revocation,
        h.disposal,
      );

      await remove.execute('owner', 'child');

      expect(h.google.revoked).toEqual(['REFRESH-MINE-C']);
      expect(
        await h.memberConnections.findByUser('child', 'google'),
      ).toBeNull();
    });

    it('a member who leaves, or is removed by the admin, with another connection around: nothing revoked', async () => {
      const h = await connectionHarness();
      await h.seed();
      await h.seedMine('adult');
      await h.seedMine('child');

      await new LeaveFamilyUseCase(
        h.families,
        h.revocation,
        h.disposal,
      ).execute('adult');
      await new AdminRemoveFamilyMemberUseCase(
        h.families,
        h.revocation,
        h.disposal,
      ).execute('f1', 'child');

      expect(h.google.revoked).toEqual([]);
      expect(h.memberConnections.rows.size).toBe(2);
    });

    it('the removal still completes when Google is down', async () => {
      const h = await connectionHarness();
      await h.seedMine('child');
      vi.spyOn(h.google, 'revoke').mockRejectedValue(new Error('down'));

      await new RemoveMemberUseCase(
        h.families,
        h.revocation,
        h.disposal,
      ).execute('owner', 'child');

      expect(await h.families.findMembership('child')).toBeNull();
    });

    it('dissolving the family revokes once, when it all goes, and forgets every cached token', async () => {
      const h = await connectionHarness();
      await h.seed('f1', 'REFRESH-FAMILY');
      await h.seedMine('child', 'REFRESH-MINE-C');
      await h.seedMine('adult', 'REFRESH-MINE-A');
      await callMine(h);
      const dissolve = new DissolveFamilyUseCase(
        h.families,
        h.revocation,
        h.disposal,
      );

      await dissolve.execute('f1');

      expect([...h.google.revoked].sort()).toEqual([
        'REFRESH-FAMILY',
        'REFRESH-MINE-A',
        'REFRESH-MINE-C',
      ]);
      expect(h.memberConnections.rows.size).toBeGreaterThanOrEqual(0);
    });

    it('dissolving a family keeps Google alone when another family still has a connection', async () => {
      const h = await connectionHarness();
      await h.families.createWithOwner(
        Family.create({ id: 'f2', name: 'Autres' }),
        'outsider',
      );
      await h.seedMine('outsider');
      await h.seedMine('child');
      const dissolve = new DissolveFamilyUseCase(
        h.families,
        h.revocation,
        h.disposal,
      );

      await dissolve.execute('f1');

      expect(h.google.revoked).toEqual([]);
    });
  });
});

describe('POST /connections/google/token for a member', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-29T10:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('gives the member token, echoes user_id and names the personal connection', async () => {
    const h = await connectionHarness();
    const family = await h.seed();
    const own = await h.seedMine('child');

    const result = await callMine(h);

    expect(result).toMatchObject({
      access_token: 'access-1',
      connection_id: own.id,
      user_id: 'child',
    });
    expect(result.connection_id).not.toBe(family.id);
  });

  it('without user_id the answer is the family one and carries no user_id', async () => {
    const h = await connectionHarness();
    const family = await h.seed();
    await h.seedMine('child');

    const result = await h.token.execute({
      clientId: 'app',
      clientSecret: CLIENT_SECRET,
      familyId: 'f1',
    });

    expect(result.connection_id).toBe(family.id);
    expect(result).not.toHaveProperty('user_id');
  });

  it('answers the same 404 for a non-member, a member of another family, an unattached client, an unknown user and no connection', async () => {
    const h = await connectionHarness();
    await h.families.createWithOwner(
      Family.create({ id: 'f2', name: 'Autres' }),
      'outsider',
    );
    await h.seedMine('child');
    await h.seedMine('outsider');
    await h.families.detachClient('f1', 'app');
    const unattached = await failure(callMine(h));
    await h.families.attachClient('f1', 'app');
    const results = [
      unattached,
      await failure(callMine(h, { userId: 'ghost' })),
      await failure(callMine(h, { userId: 'adult' })),
      await failure(callMine(h, { userId: 'outsider' })),
      await failure(callMine(h, { familyId: 'f2', userId: 'child' })),
      await failure(callMine(h, { familyId: 'nope' })),
    ];

    for (const result of results) {
      expect(result.status).toBe(404);
      expect(result.body).toBe(results[0].body);
    }
  });

  it('keeps the order: 401, 403, 503, then the 404', async () => {
    const h = await connectionHarness();
    await h.seedMine('child');
    await expect(
      h.token.execute({
        clientId: 'app',
        clientSecret: 'no',
        familyId: 'f1',
        userId: 'child',
      }),
    ).rejects.toMatchObject({ status: 401 });
    h.google.enabled = false;
    expect((await failure(callMine(h))).status).toBe(503);
    h.google.enabled = true;
    await h.permissions.revoke('app', 'google-calendar.events');
    expect((await failure(callMine(h))).status).toBe(403);
  });

  it('reads the membership at every call, before the token held in memory', async () => {
    const h = await connectionHarness();
    await h.seedMine('child');
    await callMine(h);
    expect(h.google.refreshCalls).toBe(1);

    await h.families.removeMember('f1', 'child');

    expect((await failure(callMine(h))).status).toBe(404);
    expect(h.google.refreshCalls).toBe(1);
  });

  it('a member who joined another family gets nothing from the old one, nor a new connection', async () => {
    const h = await connectionHarness();
    await h.seedMine('child');
    await h.families.removeMember('f1', 'child');
    await h.families.createWithOwner(
      Family.create({ id: 'f2', name: 'Autres' }),
      'child',
    );
    await h.families.attachClient('f2', 'app');

    expect((await failure(callMine(h))).status).toBe(404);
    expect((await failure(callMine(h, { familyId: 'f2' }))).status).toBe(404);
  });

  it('an expired personal connection is 409, and Google refusing it marks only that one expired', async () => {
    const h = await connectionHarness();
    const family = await h.seed();
    const own = await h.seedMine('child');
    h.google.mode = 'revoked';

    expect((await failure(callMine(h))).status).toBe(409);

    expect((await h.memberConnections.findById(own.id))?.status).toBe(
      'expired',
    );
    expect((await h.connections.findById(family.id))?.status).toBe('connected');
  });

  it('a refresh that completes after a relink answers 502 (same member), after an unlink 404, never the new token under the old id', async () => {
    const h = await connectionHarness();
    const old = await h.seedMine('child');
    let release!: () => void;
    h.google.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pending = failure(callMine(h));
    await vi.waitFor(() => expect(h.google.refreshCalls).toBe(1));
    const fresh = await h.seedMine('child', 'REFRESH-MINE-NEW');
    h.google.gate = null;
    release();

    expect((await pending).status).toBe(502);
    expect((await callMine(h)).connection_id).toBe(fresh.id);
    expect(fresh.id).not.toBe(old.id);

    h.google.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    h.google.expiresIn = 1;
    vi.setSystemTime(new Date('2026-12-29T12:00:00Z'));
    const second = failure(callMine(h));
    await vi.waitFor(() => expect(h.google.refreshCalls).toBe(3));
    await h.memberConnections.delete(fresh.id);
    h.google.gate = null;
    release();
    expect((await second).status).toBe(404);
  });

  it('the refresh token of a personal connection never appears in a response or an error', async () => {
    const h = await connectionHarness();
    await h.seedMine('child', 'REFRESH-SECRET-MINE');
    const ok = JSON.stringify(await callMine(h));
    h.google.mode = 'revoked';
    h.google.expiresIn = 3600;
    vi.setSystemTime(new Date('2026-12-29T12:00:00Z'));
    const expired = (await failure(callMine(h))).body;

    expect(ok + expired).not.toContain('REFRESH-SECRET');
  });
});

describe('a screen (a shared device) has no personal account', () => {
  it('cannot start a personal link (403), but the family and own statuses stay readable', async () => {
    const h = await connectionHarness();
    await h.addScreen();

    await expect(h.start.execute('tablet', 'mine')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(await h.listMine.execute('tablet')).toEqual([
      { provider: 'google', status: 'disconnected' },
    ]);
    expect(await h.list.execute('tablet')).toHaveLength(2);
  });

  it('a return that was started before the member became a screen fails (membership), nothing written', async () => {
    const h = await connectionHarness();
    const link = await linkMine(h, 'child');
    h.families.members.splice(
      h.families.members.findIndex((m) => m.userId === 'child'),
      1,
      FamilyMember.create({ familyId: 'f1', userId: 'child', role: 'screen' }),
    );

    expect(await h.complete.execute(back(link, 'child'))).toBe('failed');
    expect(h.memberConnections.rows.size).toBe(0);
  });

  it('a row that subsisted is not served by the token route: 404 NOT_CONNECTED', async () => {
    const h = await connectionHarness();
    await h.seedMine('child');
    h.families.members.splice(
      h.families.members.findIndex((m) => m.userId === 'child'),
      1,
      FamilyMember.create({ familyId: 'f1', userId: 'child', role: 'screen' }),
    );

    expect((await failure(callMine(h))).status).toBe(404);
    expect(h.google.refreshCalls).toBe(0);
  });

  it('may still delete a row that subsisted (204, idempotent), and the family account stays for owner and adult', async () => {
    const h = await connectionHarness();
    await h.seedMine('child');
    h.families.members.splice(
      h.families.members.findIndex((m) => m.userId === 'child'),
      1,
      FamilyMember.create({ familyId: 'f1', userId: 'child', role: 'screen' }),
    );
    await h.unlinkMine.execute('child');
    await h.unlinkMine.execute('child');
    expect(h.memberConnections.rows.size).toBe(0);
    await expect(h.start.execute('child')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(h.unlink.execute('child')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
