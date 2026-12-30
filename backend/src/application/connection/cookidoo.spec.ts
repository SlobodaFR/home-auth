import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Connection } from '../../domain/connection/connection';
import { Family } from '../../domain/family/family';
import { DissolveFamilyUseCase } from '../family/admin-families.use-cases';
import {
  CLIENT_SECRET,
  ConnectionHarness,
  connectionHarness,
} from '../test/connection-harness';
import { openCookidooSecret } from './cookidoo-secret';

const PASSWORD = 'right-password';
const caller = { clientId: 'app', clientSecret: CLIENT_SECRET, familyId: 'f1' };

async function failure(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e as { getStatus(): number; getResponse(): unknown },
  );
  const response = error?.getResponse() as { code?: string } | undefined;
  return {
    status: error?.getStatus(),
    code: response?.code,
    body: JSON.stringify(error?.getResponse()),
  };
}

function gate() {
  let release!: () => void;
  const opened = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { opened, release };
}

const secretOf = (h: ConnectionHarness, id: string) => {
  const row = h.connections.rows.get(id);
  return openCookidooSecret(h.secretBox, id, row!.encryptedSecret);
};

const cookidooRow = (h: ConnectionHarness) =>
  [...h.connections.rows.values()].find((c) => c.provider === 'cookidoo');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-30T10:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('linking Cookidoo', () => {
  it('stores the session and the password sealed under <id>:cookidoo, for owner and adult', async () => {
    const h = await connectionHarness();

    await h.linkCookidoo.execute('adult', {
      email: 'parent@example.com',
      password: PASSWORD,
    });

    const row = cookidooRow(h)!;
    expect(row.status).toBe('connected');
    expect(row.encryptedSecret).not.toContain(PASSWORD);
    expect(row.encryptedSecret).not.toContain('parent@example.com');
    const secret = secretOf(h, row.id);
    expect(secret).toMatchObject({
      email: 'parent@example.com',
      password: PASSWORD,
      localization: { countryCode: 'fr', language: 'fr-FR' },
    });
    expect(secret.cookies).toHaveLength(1);
    // A secret cannot pass from Google's AAD to this one.
    expect(() =>
      h.secretBox.decrypt(row.encryptedSecret, `${row.id}:google`),
    ).toThrow(/./);
  });

  it('a child cannot, a stranger has no family, nothing is stored', async () => {
    const h = await connectionHarness();
    const body = { email: 'a@example.com', password: PASSWORD };

    await expect(h.linkCookidoo.execute('child', body)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      h.linkCookidoo.execute('outsider', body),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(h.connections.rows.size).toBe(0);
    expect(h.cookidoo.logins).toEqual([]);
  });

  it('503 CONNECTIONS_DISABLED when the connector is not configured', async () => {
    const h = await connectionHarness();
    h.cookidoo.enabled = false;

    const result = await failure(
      h.linkCookidoo.execute('owner', {
        email: 'a@example.com',
        password: PASSWORD,
      }),
    );

    expect([result.status, result.code]).toEqual([503, 'CONNECTIONS_DISABLED']);
  });

  it('relinking replaces the connection with a new id and leaves Google alone', async () => {
    const h = await connectionHarness();
    const google = await h.seed();
    const body = { email: 'parent@example.com', password: PASSWORD };
    await h.linkCookidoo.execute('owner', body);
    const first = cookidooRow(h)!;

    await h.linkCookidoo.execute('owner', body);

    expect(cookidooRow(h)!.id).not.toBe(first.id);
    expect(
      [...h.connections.rows.values()].filter((c) => c.provider === 'cookidoo'),
    ).toHaveLength(1);
    expect(h.connections.rows.get(google.id)).toBeDefined();
  });

  it('a wrong password is a 422, stores nothing and keeps the previous connection', async () => {
    const h = await connectionHarness();
    await h.linkCookidoo.execute('owner', {
      email: 'parent@example.com',
      password: PASSWORD,
    });
    const previous = cookidooRow(h)!;

    const result = await failure(
      h.linkCookidoo.execute('owner', {
        email: 'parent@example.com',
        password: 'WRONG-PW-123',
      }),
    );

    expect([result.status, result.code]).toEqual([422, 'INVALID_CREDENTIALS']);
    expect(cookidooRow(h)!.id).toBe(previous.id);
    expect(result.body).not.toContain('WRONG-PW-123');
  });

  it('an outage is a 502, stores nothing, and does not count against the 5 tries', async () => {
    const h = await connectionHarness();
    h.cookidoo.loginMode = 'down';
    const statuses: (number | undefined)[] = [];
    for (let i = 0; i < 7; i += 1) {
      statuses.push(
        (
          await failure(
            h.linkCookidoo.execute('owner', {
              email: 'a@example.com',
              password: PASSWORD,
            }),
          )
        ).status,
      );
    }

    expect(statuses).toEqual([502, 502, 502, 502, 502, 502, 502]);
    expect(h.connections.rows.size).toBe(0);
    h.cookidoo.loginMode = 'ok';
    await h.linkCookidoo.execute('owner', {
      email: 'a@example.com',
      password: PASSWORD,
    });
    expect(cookidooRow(h)).toBeDefined();
  });

  it('5 refused tries an hour per family, then a 429 without asking Cookidoo; the hour passes', async () => {
    const h = await connectionHarness();
    const wrong = { email: 'a@example.com', password: 'nope' };
    for (let i = 0; i < 5; i += 1) {
      expect(
        (await failure(h.linkCookidoo.execute('owner', wrong))).status,
      ).toBe(422);
    }
    const attempts = h.cookidoo.logins.length;

    const blocked = await failure(
      h.linkCookidoo.execute('owner', {
        email: 'a@example.com',
        password: PASSWORD,
      }),
    );

    expect([blocked.status, blocked.code]).toEqual([429, 'RATE_LIMITED']);
    expect(h.cookidoo.logins).toHaveLength(attempts);
    vi.setSystemTime(new Date('2026-12-30T11:00:01Z'));
    await h.linkCookidoo.execute('owner', {
      email: 'a@example.com',
      password: PASSWORD,
    });
    expect(cookidooRow(h)).toBeDefined();
  });

  it('one login at a time per family: a second link waits for the first', async () => {
    const h = await connectionHarness();
    const held = gate();
    h.cookidoo.loginGate = held.opened;
    const body = { email: 'a@example.com', password: PASSWORD };

    const first = h.linkCookidoo.execute('owner', body);
    const second = h.linkCookidoo.execute('adult', body);
    await vi.waitFor(() => expect(h.cookidoo.logins).toHaveLength(1));
    await Promise.resolve();
    expect(h.cookidoo.logins).toHaveLength(1);
    held.release();
    await Promise.all([first, second]);

    expect(h.cookidoo.logins).toHaveLength(2);
  });

  it('refuses when the caller lost their rights while Cookidoo was answering', async () => {
    const h = await connectionHarness();
    const held = gate();
    h.cookidoo.loginGate = held.opened;

    const pending = failure(
      h.linkCookidoo.execute('adult', {
        email: 'a@example.com',
        password: PASSWORD,
      }),
    );
    await vi.waitFor(() => expect(h.cookidoo.logins).toHaveLength(1));
    await h.families.removeMember('f1', 'adult');
    held.release();

    expect((await pending).status).toBe(404);
    expect(h.connections.rows.size).toBe(0);
  });
});

describe('unlinking Cookidoo', () => {
  it('deletes the connection with its password, idempotently, and only Cookidoo', async () => {
    const h = await connectionHarness();
    const google = await h.seed();
    await h.seedCookidoo();

    await h.unlinkCookidoo.execute('adult');
    await h.unlinkCookidoo.execute('adult');

    expect(cookidooRow(h)).toBeUndefined();
    expect(h.connections.rows.get(google.id)).toBeDefined();
    expect(h.google.revoked).toEqual([]);
  });

  it('is refused to a child, 503 when disabled', async () => {
    const h = await connectionHarness();
    await h.seedCookidoo();

    await expect(h.unlinkCookidoo.execute('child')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    h.cookidoo.enabled = false;
    expect((await failure(h.unlinkCookidoo.execute('owner'))).status).toBe(503);
    expect(cookidooRow(h)).toBeDefined();
  });
});

describe('statuses', () => {
  it('any member sees connected / expired, never the e-mail', async () => {
    const h = await connectionHarness();
    const row = await h.seedCookidoo();

    const seen = JSON.stringify(await h.list.execute('child'));

    expect(seen).toContain('"cookidoo","status":"connected"');
    expect(seen).not.toContain('example.com');
    await h.connections.markExpired(row.id);
    expect(await h.list.execute('child')).toContainEqual({
      provider: 'cookidoo',
      status: 'expired',
    });
  });
});

describe('the Google revocation rule ignores Cookidoo rows', () => {
  it('unlinking Google revokes at Google even when a Cookidoo row exists', async () => {
    const h = await connectionHarness();
    await h.seed('f1', 'REFRESH-FAMILY');
    await h.seedCookidoo();

    await h.unlink.execute('owner');

    expect(h.google.revoked).toEqual(['REFRESH-FAMILY']);
    expect(cookidooRow(h)).toBeDefined();
  });

  it('a member leaving, or the dissolution, revokes with a Cookidoo row around, and nothing of Cookidoo is revoked', async () => {
    const h = await connectionHarness();
    await h.seedCookidoo();
    await h.seedMine('child', 'REFRESH-MINE-C');
    await h.seed('f1', 'REFRESH-FAMILY');

    await new DissolveFamilyUseCase(
      h.families,
      h.revocation,
      h.disposal,
    ).execute('f1');

    expect([...h.google.revoked].sort()).toEqual([
      'REFRESH-FAMILY',
      'REFRESH-MINE-C',
    ]);
  });

  it('countExcept and findAllByFamily only see their provider', async () => {
    const h = await connectionHarness();
    const google = await h.seed();
    const cookidoo = await h.seedCookidoo();

    expect(await h.connections.countExcept([], 'google')).toBe(1);
    expect(await h.connections.countExcept([google.id], 'google')).toBe(0);
    expect(
      (await h.connections.findAllByFamily('f1', 'cookidoo')).map((c) => c.id),
    ).toEqual([cookidoo.id]);
  });
});

describe('reading recipes (service to service)', () => {
  const search = (h: ConnectionHarness, query = 'tarte') =>
    h.recipes.search(caller, query);

  describe('authorization, in the order of the Google token', () => {
    it('401, then 403, then 503, then the single 404', async () => {
      const h = await connectionHarness();
      await h.seedCookidoo();
      const bad = await failure(
        h.recipes.search({ ...caller, clientSecret: 'no' }, 'tarte'),
      );
      await h.permissions.revoke('app', 'cookidoo.read');
      const forbidden = await failure(search(h));
      await h.permissions.allow('app', 'cookidoo.read');
      h.cookidoo.enabled = false;
      const disabled = await failure(search(h));
      h.cookidoo.enabled = true;

      expect([
        bad.status,
        forbidden.status,
        forbidden.code,
        disabled.status,
      ]).toEqual([401, 403, 'CONNECTION_FORBIDDEN', 503]);
    });

    it('the Google permission does not open Cookidoo', async () => {
      const h = await connectionHarness();
      await h.seedCookidoo();
      await h.permissions.revoke('app', 'cookidoo.read');

      expect((await failure(search(h))).status).toBe(403);
    });

    it('not connected, unknown family and an unattached client all answer the same 404', async () => {
      const h = await connectionHarness();
      const none = await failure(search(h));
      await h.seedCookidoo();
      await h.families.detachClient('f1', 'app');
      const unattached = await failure(search(h));
      const unknown = await failure(
        h.recipes.search({ ...caller, familyId: 'nope' }, 'tarte'),
      );

      expect([none.status, unattached.status, unknown.status]).toEqual([
        404, 404, 404,
      ]);
      expect(new Set([none.body, unattached.body, unknown.body]).size).toBe(1);
    });

    it('its own limit: 60 a minute per client, apart from Google', async () => {
      const h = await connectionHarness();
      await h.seedCookidoo();
      for (let i = 0; i < 60; i += 1) {
        await search(h);
      }

      const limited = await failure(search(h));

      expect([limited.status, limited.code]).toEqual([429, 'RATE_LIMITED']);
      await h.seed();
      expect(
        await h.token.execute({
          clientId: 'app',
          clientSecret: CLIENT_SECRET,
          familyId: 'f1',
        }),
      ).toBeDefined();
    }, 30_000);

    it('an expired connection is a 409', async () => {
      const h = await connectionHarness();
      const row = await h.seedCookidoo();
      await h.connections.markExpired(row.id);

      const result = await failure(search(h));

      expect([result.status, result.code]).toEqual([409, 'CONNECTION_EXPIRED']);
      expect(h.cookidoo.calls).toEqual([]);
    });
  });

  describe('the three routes', () => {
    it('search: asks for 20, answers recipes and the connection id', async () => {
      const h = await connectionHarness();
      const row = await h.seedCookidoo();
      h.cookidoo.data.search_recipes = {
        recipes: [{ id: 'r1', name: 'Tarte' }],
        total: 1,
      };

      const result = await search(h);

      expect(result).toEqual({
        connection_id: row.id,
        recipes: [
          {
            kind: 'cookidoo',
            id: 'r1',
            name: 'Tarte',
            url: 'https://cookidoo.fr/recipes/recipe/fr-FR/r1',
          },
        ],
      });
      expect(h.cookidoo.calls[0]).toMatchObject({
        method: 'search_recipes',
        params: { query: 'tarte', page_size: 20 },
      });
    });

    it('saved: two reads, shopping flagged custom when it is a personal recipe', async () => {
      const h = await connectionHarness();
      await h.seedCookidoo();
      h.cookidoo.data.get_shopping_list_recipes = [
        { id: 'r1', name: 'A' },
        { id: 'c1', name: 'B' },
      ];
      h.cookidoo.data.list_custom_recipes = [{ id: 'c1', name: 'B' }];

      const result = await h.recipes.saved(caller);

      expect(result.shopping.map((r) => r.kind)).toEqual([
        'cookidoo',
        'custom',
      ]);
      expect(result.custom.map((r) => r.id)).toEqual(['c1']);
      expect(h.cookidoo.calls.map((c) => c.method)).toEqual([
        'get_shopping_list_recipes',
        'list_custom_recipes',
      ]);
    });

    it('get: kind picks the method; a personal recipe has one-line ingredients', async () => {
      const h = await connectionHarness();
      await h.seedCookidoo();
      h.cookidoo.data.get_custom_recipe = {
        name: 'Gâteau',
        serving_size: 4,
        ingredients: ['2 oeufs'],
      };
      h.cookidoo.data.get_recipe_details = {
        name: 'Tarte',
        serving_size: 6,
        ingredients: [{ name: 'farine', description: '200 g' }],
      };

      const custom = await h.recipes.get(caller, 'custom', 'c1');
      const official = await h.recipes.get(caller, 'cookidoo', 'r1');

      expect(custom.recipe.ingredients).toEqual([
        { name: '2 oeufs', quantity: null },
      ]);
      expect(official.recipe.ingredients).toEqual([
        { name: 'farine', quantity: '200 g' },
      ]);
      expect(h.cookidoo.calls.map((c) => [c.method, c.params])).toEqual([
        ['get_custom_recipe', { id: 'c1' }],
        ['get_recipe_details', { id: 'r1' }],
      ]);
    });

    it('only reading methods are ever called', async () => {
      const h = await connectionHarness();
      await h.seedCookidoo();
      await search(h);
      await h.recipes.saved(caller);
      await h.recipes.get(caller, 'cookidoo', 'r1').catch(() => undefined);
      await h.recipes.get(caller, 'custom', 'c1').catch(() => undefined);

      const allowed = [
        'search_recipes',
        'get_shopping_list_recipes',
        'list_custom_recipes',
        'get_recipe_details',
        'get_custom_recipe',
      ];
      expect(h.cookidoo.calls.every((c) => allowed.includes(c.method))).toBe(
        true,
      );
    });

    it('an unexpected shape is a 502 with no content', async () => {
      const h = await connectionHarness();
      await h.seedCookidoo();
      h.cookidoo.data.search_recipes = {
        recipes: [{ id: 'a/../b', name: 'LEAK-SHAPE' }],
      };

      const result = await failure(search(h));

      expect(result.status).toBe(502);
      expect(result.body).not.toContain('LEAK-SHAPE');
    });

    it('the connector failing is a 502', async () => {
      const h = await connectionHarness();
      await h.seedCookidoo();
      h.cookidoo.callMode = 'down';

      expect((await failure(search(h))).status).toBe(502);
    });

    it('a secret that cannot be opened is a 502', async () => {
      const h = await connectionHarness();
      const row = await h.seedCookidoo();
      h.connections.rows.set(
        row.id,
        Connection.create({
          id: row.id,
          familyId: row.familyId,
          provider: 'cookidoo',
          status: 'connected',
          encryptedSecret: 'v1.garbage',
          createdAt: row.createdAt,
        }),
      );

      expect((await failure(search(h))).status).toBe(502);
    });
  });

  describe('automatic reconnection', () => {
    it('a refused session: logs in once with the kept password, saves the cookies, retries once', async () => {
      const h = await connectionHarness();
      const row = await h.seedCookidoo();
      const before = secretOf(h, row.id).cookies;
      h.cookidoo.expireAll();

      await search(h);

      expect(h.cookidoo.logins).toEqual([
        { email: 'parent@example.com', password: PASSWORD },
      ]);
      expect(h.cookidoo.calls).toHaveLength(2);
      expect(secretOf(h, row.id).cookies).not.toEqual(before);
      expect(h.cookidoo.calls[1].cookie).toBe(
        String(secretOf(h, row.id).cookies[0].value),
      );
      // The next call needs no login.
      await search(h);
      expect(h.cookidoo.logins).toHaveLength(1);
    });

    it('still refused after the reconnection: 502, and no new attempt for 10 minutes', async () => {
      const h = await connectionHarness();
      await h.seedCookidoo();
      h.cookidoo.expireAll();
      h.cookidoo.callMode = 'ok';
      h.cookidoo.refuseNewSessions = true;

      expect((await failure(search(h))).status).toBe(502);
      expect((await failure(search(h))).status).toBe(502);
      expect(h.cookidoo.logins).toHaveLength(1);

      vi.setSystemTime(new Date('2026-12-30T10:10:01Z'));
      await failure(search(h));
      expect(h.cookidoo.logins).toHaveLength(2);
    });

    it('a wrong password at the reconnection: expired, password erased, 409, and no more attempt', async () => {
      const h = await connectionHarness();
      const row = await h.seedCookidoo();
      h.cookidoo.expireAll();
      h.cookidoo.accepted = 'changed-at-cookidoo';

      const first = await failure(search(h));
      const second = await failure(search(h));

      expect([first.status, first.code, second.status]).toEqual([
        409,
        'CONNECTION_EXPIRED',
        409,
      ]);
      expect(h.connections.rows.get(row.id)!.status).toBe('expired');
      const secret = secretOf(h, row.id);
      expect(secret.password).toBeNull();
      expect(h.connections.rows.get(row.id)!.encryptedSecret).not.toContain(
        PASSWORD,
      );
      expect(h.cookidoo.logins).toHaveLength(1);
      // The status says to type the password again.
      expect(await h.list.execute('child')).toContainEqual({
        provider: 'cookidoo',
        status: 'expired',
      });
    });

    it('relinking after an expiry works again', async () => {
      const h = await connectionHarness();
      await h.seedCookidoo();
      h.cookidoo.expireAll();
      h.cookidoo.accepted = 'new-password';
      await failure(search(h));

      await h.linkCookidoo.execute('owner', {
        email: 'parent@example.com',
        password: 'new-password',
      });

      expect((await search(h)).recipes).toEqual([]);
    });

    it('unavailable at the reconnection: 502, and the next attempt waits 10 minutes', async () => {
      const h = await connectionHarness();
      await h.seedCookidoo();
      h.cookidoo.expireAll();
      h.cookidoo.loginMode = 'down';

      expect((await failure(search(h))).status).toBe(502);
      expect((await failure(search(h))).status).toBe(502);
      expect(h.cookidoo.logins).toHaveLength(1);
      vi.setSystemTime(new Date('2026-12-30T10:10:01Z'));
      h.cookidoo.loginMode = 'ok';
      await search(h);
      expect(h.cookidoo.logins).toHaveLength(2);
    });

    it('the password is erased only if the connection is still the same: a relink during the login keeps the new one', async () => {
      const h = await connectionHarness();
      const old = await h.seedCookidoo();
      h.cookidoo.expireAll();
      h.cookidoo.accepted = 'changed-at-cookidoo';
      const held = gate();
      h.cookidoo.loginGate = held.opened;

      const pending = failure(search(h));
      await vi.waitFor(() => expect(h.cookidoo.logins).toHaveLength(1));
      h.cookidoo.loginGate = null;
      const replaced = await h.seedCookidoo('f1', {
        email: 'parent@example.com',
        password: 'changed-at-cookidoo',
      });
      held.release();

      expect((await pending).status).toBe(502);
      expect(h.connections.rows.get(old.id)).toBeUndefined();
      expect(h.connections.rows.get(replaced.id)!.status).toBe('connected');
      expect(secretOf(h, replaced.id).password).toBe('changed-at-cookidoo');
    });

    it('no password left (expired state seen as connected): 409, no login', async () => {
      const h = await connectionHarness();
      await h.seedCookidoo('f1', {
        email: 'parent@example.com',
        password: null,
      });
      h.cookidoo.expireAll();

      expect((await failure(search(h))).status).toBe(409);
      expect(h.cookidoo.logins).toEqual([]);
    });

    it('the reconnection shares the login lock with the link', async () => {
      const h = await connectionHarness();
      await h.seedCookidoo();
      h.cookidoo.expireAll();
      const held = gate();
      h.cookidoo.loginGate = held.opened;

      const reading = search(h);
      await vi.waitFor(() => expect(h.cookidoo.logins).toHaveLength(1));
      const linking = h.linkCookidoo.execute('owner', {
        email: 'parent@example.com',
        password: PASSWORD,
      });
      await Promise.resolve();
      expect(h.cookidoo.logins).toHaveLength(1);
      held.release();
      await Promise.all([reading.catch(() => undefined), linking]);

      expect(h.cookidoo.logins).toHaveLength(2);
    });
  });

  describe('one call at a time per connection', () => {
    it('serialises the calls and saves renewed cookies before the next one', async () => {
      const h = await connectionHarness();
      await h.seedCookidoo();
      h.cookidoo.rotate = true;
      const held = gate();
      h.cookidoo.gate = held.opened;

      const all = [search(h), search(h), search(h)];
      await vi.waitFor(() => expect(h.cookidoo.calls).toHaveLength(1));
      held.release();
      h.cookidoo.gate = null;
      await Promise.all(all);

      expect(h.cookidoo.maxActive).toBe(1);
      expect(new Set(h.cookidoo.calls.map((c) => c.cookie)).size).toBe(3);
      expect(h.cookidoo.logins).toEqual([]);
    });

    it('5 may wait, the next is a 502 at once', async () => {
      const h = await connectionHarness();
      const row = await h.seedCookidoo();
      const held = gate();
      h.cookidoo.gate = held.opened;
      const read = () =>
        h.cookidooBroker.call(row, 'search_recipes', { query: 'tarte' });
      const inQueue = Array.from({ length: 6 }, read);

      const refused = await failure(read());
      held.release();
      h.cookidoo.gate = null;

      expect([refused.status, refused.code]).toEqual([
        502,
        'PROVIDER_UNAVAILABLE',
      ]);
      expect((await Promise.all(inQueue)).length).toBe(6);
      expect(h.cookidoo.calls).toHaveLength(6);
    });

    it('renewed cookies are not saved on a connection that was replaced meanwhile: 502, the new secret is untouched', async () => {
      const h = await connectionHarness();
      await h.seedCookidoo();
      h.cookidoo.rotate = true;
      const held = gate();
      h.cookidoo.gate = held.opened;

      const pending = failure(search(h));
      await vi.waitFor(() => expect(h.cookidoo.calls).toHaveLength(1));
      const replaced = await h.seedCookidoo();
      const sealed = h.connections.rows.get(replaced.id)!.encryptedSecret;
      held.release();

      expect((await pending).status).toBe(502);
      expect(h.connections.rows.get(replaced.id)!.encryptedSecret).toBe(sealed);
    });

    it('a connection deleted while the call waited is a 404', async () => {
      const h = await connectionHarness();
      const row = await h.seedCookidoo();
      const held = gate();
      h.cookidoo.gate = held.opened;
      const first = search(h);
      await vi.waitFor(() => expect(h.cookidoo.calls).toHaveLength(1));
      const second = failure(search(h));
      await h.unlinkCookidoo.execute('owner');
      held.release();
      h.cookidoo.gate = null;

      await first.catch(() => undefined);
      expect((await second).status).toBe(404);
      expect(h.connections.rows.get(row.id)).toBeUndefined();
    });
  });

  it('the password and the session never appear in a response or an error', async () => {
    const h = await connectionHarness();
    await h.seedCookidoo();
    const ok = JSON.stringify(await search(h));
    h.cookidoo.expireAll();
    h.cookidoo.accepted = 'changed-at-cookidoo';
    const expired = (await failure(search(h))).body;
    const forbidden = (
      await failure(h.recipes.search({ ...caller, clientSecret: 'x' }, 'tarte'))
    ).body;

    for (const text of [ok, expired, forbidden]) {
      expect(text).not.toContain(PASSWORD);
      expect(text).not.toContain('sess-');
      expect(text).not.toContain('parent@example.com');
    }
  });
});

describe('families do not see each other', () => {
  it('another family has no Cookidoo of its own through the same client', async () => {
    const h = await connectionHarness();
    await h.seedCookidoo();
    await h.families.createWithOwner(
      Family.create({ id: 'f2', name: 'Autres' }),
      'outsider',
    );
    await h.families.attachClient('f2', 'app');

    const result = await failure(
      h.recipes.search({ ...caller, familyId: 'f2' }, 'tarte'),
    );

    expect(result.status).toBe(404);
    expect(h.cookidoo.calls).toEqual([]);
  });
});
