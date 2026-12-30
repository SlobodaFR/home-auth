import { CanActivate, ExecutionContext, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ResolveSessionUseCase } from '../../application/auth/resolve-session.use-case';
import {
  AllowClientConnectionUseCase,
  ListClientConnectionsUseCase,
  RevokeClientConnectionUseCase,
} from '../../application/connection/client-connections.use-cases';
import {
  CompleteGoogleLinkUseCase,
  ListConnectionsUseCase,
  ListMyConnectionsUseCase,
  StartGoogleLinkUseCase,
  UnlinkGoogleUseCase,
  UnlinkMyGoogleUseCase,
} from '../../application/connection/google-connection.use-cases';
import {
  LinkCookidooUseCase,
  UnlinkCookidooUseCase,
} from '../../application/connection/cookidoo-connection.use-cases';
import { CookidooRecipesUseCase } from '../../application/connection/cookidoo-recipes.use-case';
import { GoogleTokenUseCase } from '../../application/connection/google-token.use-case';
import {
  CLIENT_SECRET,
  connectionHarness,
} from '../../application/test/connection-harness';
import { AdminClientConnectionsController } from './controllers/admin-client-connections.controller';
import { ConnectionsController } from './controllers/connections.controller';
import { AdminGuard } from './guards/admin.guard';
import { SameOriginGuard } from './guards/same-origin.guard';
import { SessionAuthGuard, SessionRequest } from './guards/session-auth.guard';

class HeaderSession implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<SessionRequest>();
    const id = req.headers['x-user'];
    if (typeof id !== 'string') {
      return false;
    }
    req.user = { id, email: `${id}@e.com`, name: id, isAdmin: id === 'admin' };
    return true;
  }
}

async function createApp() {
  const h = await connectionHarness();
  const moduleRef = await Test.createTestingModule({
    controllers: [ConnectionsController, AdminClientConnectionsController],
    providers: [
      { provide: ListConnectionsUseCase, useValue: h.list },
      { provide: StartGoogleLinkUseCase, useValue: h.start },
      { provide: CompleteGoogleLinkUseCase, useValue: h.complete },
      { provide: UnlinkGoogleUseCase, useValue: h.unlink },
      { provide: ListMyConnectionsUseCase, useValue: h.listMine },
      { provide: UnlinkMyGoogleUseCase, useValue: h.unlinkMine },
      { provide: GoogleTokenUseCase, useValue: h.token },
      { provide: LinkCookidooUseCase, useValue: h.linkCookidoo },
      { provide: UnlinkCookidooUseCase, useValue: h.unlinkCookidoo },
      { provide: CookidooRecipesUseCase, useValue: h.recipes },
      {
        provide: ResolveSessionUseCase,
        // The session cookie value is the user id here.
        useValue: {
          execute: (cookie?: string) =>
            Promise.resolve(cookie ? { id: cookie } : null),
        },
      },
      {
        provide: ListClientConnectionsUseCase,
        useValue: new ListClientConnectionsUseCase(h.clients, h.permissions),
      },
      {
        provide: AllowClientConnectionUseCase,
        useValue: new AllowClientConnectionUseCase(h.clients, h.permissions),
      },
      {
        provide: RevokeClientConnectionUseCase,
        useValue: new RevokeClientConnectionUseCase(h.clients, h.permissions),
      },
      SameOriginGuard,
      {
        provide: ConfigService,
        useValue: new ConfigService({
          AUTH_BASE_URL: 'https://auth.sloboda.fr',
          FRONTEND_URL: 'https://auth.sloboda.fr',
        }),
      },
    ],
  })
    .overrideGuard(SessionAuthGuard)
    .useValue(new HeaderSession())
    .overrideGuard(AdminGuard)
    .useValue({
      canActivate: (context: ExecutionContext) =>
        context.switchToHttp().getRequest<SessionRequest>().user?.isAdmin ===
        true,
    })
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.init();
  return { app, h };
}

describe('connections HTTP', () => {
  let app: NestExpressApplication;
  let h: Awaited<ReturnType<typeof connectionHarness>>;
  const nodeEnv = process.env.NODE_ENV;

  beforeEach(async () => {
    ({ app, h } = await createApp());
  });
  afterEach(async () => {
    process.env.NODE_ENV = nodeEnv;
    await app.close();
  });

  const post = (path: string, user: string, site = 'same-origin') =>
    request(app.getHttpServer())
      .post(path)
      .set('x-user', user)
      .set('Sec-Fetch-Site', site);

  it('GET /connections gives the statuses, never cached', async () => {
    const response = await request(app.getHttpServer())
      .get('/connections')
      .set('x-user', 'child')
      .expect(200);

    expect(response.body).toEqual([
      { provider: 'google', status: 'disconnected' },
      { provider: 'cookidoo', status: 'disconnected' },
    ]);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  describe('start', () => {
    it('returns the URL and sets the linking cookie: httpOnly, Lax, 10 minutes, no Domain', async () => {
      const response = await post('/connections/google/start', 'owner').expect(
        200,
      );

      expect(response.body.url).toContain('https://accounts.example/auth');
      const cookie = String(response.headers['set-cookie']);
      expect(cookie).toMatch(/^auth_link=/);
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('SameSite=Lax');
      expect(cookie).toContain('Path=/');
      expect(cookie).toContain('Max-Age=600');
      expect(cookie).not.toMatch(/Domain=/i);
      expect(cookie).not.toContain('Secure');
    });

    it('uses a __Host- cookie in production: Secure, Path=/, no Domain', async () => {
      process.env.NODE_ENV = 'production';

      const response = await post('/connections/google/start', 'owner').expect(
        200,
      );

      const cookie = String(response.headers['set-cookie']);
      expect(cookie).toMatch(/^__Host-auth_link=/);
      expect(cookie).toContain('Secure');
      expect(cookie).toContain('Path=/');
      expect(cookie).not.toMatch(/Domain=/i);
    });

    it('is refused cross-site (CSRF), to a child (403) and outside a family (404)', async () => {
      const statuses = [
        (await post('/connections/google/start', 'owner', 'same-site')).status,
        (await post('/connections/google/start', 'child')).status,
        (await post('/connections/google/start', 'outsider')).status,
      ];

      expect(statuses).toEqual([403, 403, 404]);
    });

    it('503 CONNECTIONS_DISABLED when not configured', async () => {
      h.google.enabled = false;

      const response = await post('/connections/google/start', 'owner').expect(
        503,
      );

      expect(response.body.code).toBe('CONNECTIONS_DISABLED');
    });
  });

  describe('own account', () => {
    it('GET /connections/mine: any member, own status only, never cached', async () => {
      await h.seedMine('child');
      const response = await request(app.getHttpServer())
        .get('/connections/mine')
        .set('x-user', 'child')
        .expect(200);

      expect(response.body).toEqual([
        { provider: 'google', status: 'connected' },
      ]);
      expect(response.headers['cache-control']).toBe('no-store');
      const other = await request(app.getHttpServer())
        .get('/connections/mine')
        .set('x-user', 'owner')
        .expect(200);
      expect(other.body).toEqual([
        { provider: 'google', status: 'disconnected' },
      ]);
    });

    it('start is open to a child, refused cross-site, 404 outside a family, 503 when off', async () => {
      const ok = await post('/connections/google/mine/start', 'child');
      const statuses = [
        ok.status,
        (await post('/connections/google/mine/start', 'child', 'same-site'))
          .status,
        (await post('/connections/google/mine/start', 'outsider')).status,
      ];
      h.google.enabled = false;
      statuses.push(
        (await post('/connections/google/mine/start', 'child')).status,
      );

      expect(statuses).toEqual([200, 403, 404, 503]);
      expect(String(ok.headers['set-cookie'])).toMatch(/^auth_link=/);
    });

    it('the return of a personal link redirects with account=mine and writes only the member row', async () => {
      const start = await post('/connections/google/mine/start', 'child');
      const cookie = String(start.headers['set-cookie']).split(';')[0];
      const state = new URL(start.body.url as string).searchParams.get(
        'state',
      )!;

      const response = await request(app.getHttpServer())
        .get('/connections/google/callback')
        .query({ code: 'c', state })
        .set('Cookie', [cookie, 'auth_session=child'])
        .expect(302);

      expect(response.headers.location).toBe(
        'https://auth.sloboda.fr/famille?google=ok&account=mine',
      );
      expect(h.memberConnections.rows.size).toBe(1);
      expect(h.connections.rows.size).toBe(0);
    });

    it('a failed personal return keeps account=mine', async () => {
      const start = await post('/connections/google/mine/start', 'child');
      const cookie = String(start.headers['set-cookie']).split(';')[0];

      const response = await request(app.getHttpServer())
        .get('/connections/google/callback')
        .query({ error: 'access_denied' })
        .set('Cookie', [cookie, 'auth_session=child'])
        .expect(302);

      expect(response.headers.location).toBe(
        'https://auth.sloboda.fr/famille?google=failed&account=mine',
      );
    });

    it('DELETE /connections/google/mine: any member, idempotent, only their own, refused cross-site, 503 when off', async () => {
      await h.seedMine('child');
      await h.seedMine('adult');
      const del = (user: string, site = 'same-origin') =>
        request(app.getHttpServer())
          .delete('/connections/google/mine')
          .set('x-user', user)
          .set('Sec-Fetch-Site', site);

      const statuses = [
        (await del('child', 'same-site')).status,
        (await del('child')).status,
        (await del('child')).status,
      ];
      h.google.enabled = false;
      statuses.push((await del('adult')).status);

      expect(statuses).toEqual([403, 204, 204, 503]);
      expect(h.memberConnections.rows.size).toBe(1);
    });

    it('the token route takes an optional user_id and echoes it; a non-member is the same 404', async () => {
      await h.seedMine('child');
      const call = (body: object) =>
        request(app.getHttpServer())
          .post('/connections/google/token')
          .send({
            client_id: 'app',
            client_secret: 's3cret',
            family_id: 'f1',
            ...body,
          });

      const ok = await call({ user_id: 'child' }).expect(200);
      const statuses = [
        (await call({ user_id: 'ghost' })).status,
        (await call({ user_id: 'adult' })).status,
        (await call({ user_id: 42 })).status,
        (await call({ user_id: '' })).status,
      ];

      expect(ok.body).toMatchObject({ user_id: 'child' });
      expect(statuses).toEqual([404, 404, 400, 400]);
    });
  });

  describe('cookidoo', () => {
    const PASSWORD = 'Sup3r-Secret-Pw!';
    const put = (user: string, body: unknown, site = 'same-origin') =>
      request(app.getHttpServer())
        .put('/connections/cookidoo')
        .set('x-user', user)
        .set('Sec-Fetch-Site', site)
        .send(body as object);
    const service = (path: string, body: object) =>
      request(app.getHttpServer())
        .post(`/connections/cookidoo/recipes/${path}`)
        .send({
          client_id: 'app',
          client_secret: CLIENT_SECRET,
          family_id: 'f1',
          ...body,
        });

    it('PUT links (204), refused cross-site, to a child (403), outside a family (404)', async () => {
      const body = { email: 'parent@example.com', password: 'right-password' };
      const statuses = [
        (await put('owner', body, 'same-site')).status,
        (await put('child', body)).status,
        (await put('outsider', body)).status,
        (await put('adult', body)).status,
      ];

      expect(statuses).toEqual([403, 403, 404, 204]);
      expect(h.connections.rows.size).toBe(1);
    });

    it('PUT: 422 on a wrong password, 502 on an outage, 429 after 5 refusals, 503 when off', async () => {
      const wrong = { email: 'parent@example.com', password: PASSWORD };
      const refused = await put('owner', wrong);
      expect([refused.status, refused.body.code]).toEqual([
        422,
        'INVALID_CREDENTIALS',
      ]);
      for (let i = 0; i < 4; i += 1) {
        await put('owner', wrong);
      }
      const limited = await put('owner', wrong);
      h.cookidoo.enabled = false;
      const disabled = await put('owner', wrong);

      expect([limited.status, limited.body.code]).toEqual([
        429,
        'RATE_LIMITED',
      ]);
      expect([disabled.status, disabled.body.code]).toEqual([
        503,
        'CONNECTIONS_DISABLED',
      ]);
    });

    it('PUT: the password is in no response, whatever the failure, validation included', async () => {
      h.cookidoo.loginMode = 'down';
      const responses = [
        await put('owner', { email: 'parent@example.com', password: PASSWORD }),
        await put('owner', {
          email: 'parent@example.com',
          password: PASSWORD.repeat(40),
        }),
        await put('owner', { email: 42, password: PASSWORD }),
        await put('owner', {
          email: 'parent@example.com',
          password: ['x', PASSWORD],
        }),
        await put('owner', { password: PASSWORD, extra: PASSWORD }),
        await put('child', { email: 'parent@example.com', password: PASSWORD }),
        await request(app.getHttpServer())
          .put('/connections/cookidoo')
          .set('x-user', 'owner')
          .set('Sec-Fetch-Site', 'same-origin')
          .set('Content-Type', 'application/json')
          .send(`{"email":"parent@example.com","password":"${PASSWORD}",`),
      ];

      expect(responses.map((r) => r.status)).toEqual([
        502, 400, 400, 400, 400, 403, 400,
      ]);
      for (const response of responses) {
        expect(JSON.stringify(response.body) + response.text).not.toContain(
          PASSWORD,
        );
      }
    });

    it('DELETE unlinks (204), idempotently, refused cross-site and to a child', async () => {
      await h.seedCookidoo();
      const del = (user: string, site = 'same-origin') =>
        request(app.getHttpServer())
          .delete('/connections/cookidoo')
          .set('x-user', user)
          .set('Sec-Fetch-Site', site);

      const statuses = [
        (await del('owner', 'same-site')).status,
        (await del('child')).status,
        (await del('owner')).status,
        (await del('owner')).status,
      ];

      expect(statuses).toEqual([403, 403, 204, 204]);
      expect(h.connections.rows.size).toBe(0);
    });

    it('service routes answer, never cached, with the documented shapes', async () => {
      const row = await h.seedCookidoo();
      h.cookidoo.data.search_recipes = {
        recipes: [{ id: 'r1', name: 'Tarte' }],
        total: 1,
      };
      h.cookidoo.data.get_custom_recipe = {
        name: 'Gâteau',
        serving_size: 4,
        ingredients: ['2 oeufs'],
      };

      const search = await service('search', { query: 'tarte' }).expect(200);
      const saved = await service('saved', {}).expect(200);
      const get = await service('get', { kind: 'custom', id: 'c1' }).expect(
        200,
      );

      expect(search.body).toEqual({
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
      expect(saved.body).toEqual({
        connection_id: row.id,
        shopping: [],
        custom: [],
      });
      expect(get.body.recipe).toMatchObject({
        kind: 'custom',
        id: 'c1',
        servings: 4,
        ingredients: [{ name: '2 oeufs', quantity: null }],
      });
      for (const response of [search, saved, get]) {
        expect(response.headers['cache-control']).toBe('no-store');
      }
    });

    it('service routes: 401, 403, 404, 409 and the 400s of the body', async () => {
      const row = await h.seedCookidoo();
      const wrongSecret = await request(app.getHttpServer())
        .post('/connections/cookidoo/recipes/saved')
        .send({ client_id: 'app', client_secret: 'no', family_id: 'f1' });
      await h.connections.markExpired(row.id);
      const expired = await service('saved', {});
      await h.connections.delete(row.id);
      const none = await service('saved', {});
      await h.permissions.revoke('app', 'cookidoo.read');
      const forbidden = await service('saved', {});
      const bad = [
        await service('search', {}),
        await service('search', { query: 'a' }),
        await service('search', { query: 'x'.repeat(81) }),
        await service('get', { kind: 'other', id: 'c1' }),
        await service('get', { kind: 'custom', id: '../etc' }),
        await service('get', { kind: 'custom', id: 'a'.repeat(65) }),
        await service('get', { kind: 'custom' }),
      ];

      expect([
        wrongSecret.status,
        expired.status,
        expired.body.code,
        none.status,
        forbidden.status,
      ]).toEqual([401, 409, 'CONNECTION_EXPIRED', 404, 403]);
      expect(bad.map((r) => r.status)).toEqual([
        400, 400, 400, 400, 400, 400, 400,
      ]);
    });

    it('GET /connections gives the Cookidoo status with no e-mail', async () => {
      await h.seedCookidoo();

      const response = await request(app.getHttpServer())
        .get('/connections')
        .set('x-user', 'child')
        .expect(200);

      expect(response.body).toEqual([
        { provider: 'google', status: 'disconnected' },
        { provider: 'cookidoo', status: 'connected' },
      ]);
    });
  });

  describe('callback', () => {
    async function started(user = 'owner') {
      const response = await post('/connections/google/start', user);
      const cookie = String(response.headers['set-cookie']).split(';')[0];
      return {
        cookie,
        state: new URL(response.body.url as string).searchParams.get('state')!,
      };
    }

    it('links and redirects to /famille?google=ok, clearing the cookie', async () => {
      const link = await started();

      const response = await request(app.getHttpServer())
        .get('/connections/google/callback')
        .query({ code: 'c', state: link.state })
        .set('Cookie', [link.cookie, 'auth_session=owner'])
        .expect(302);

      expect(response.headers.location).toBe(
        'https://auth.sloboda.fr/famille?google=ok',
      );
      expect(String(response.headers['set-cookie'])).toMatch(
        /auth_link=;.*Expires=Thu, 01 Jan 1970/,
      );
      expect(h.connections.rows.size).toBe(1);
    });

    it.each([
      [
        'without a session',
        (link: { cookie: string }) => [link.cookie],
        { code: 'c' },
      ],
      ['without the cookie', () => ['auth_session=owner'], { code: 'c' }],
      [
        'when Google says access_denied',
        (link: { cookie: string }) => [link.cookie, 'auth_session=owner'],
        { error: 'access_denied' },
      ],
      [
        "with another user's session",
        (link: { cookie: string }) => [link.cookie, 'auth_session=adult'],
        { code: 'c' },
      ],
    ])(
      'redirects to ?google=failed %s and writes nothing',
      async (_name, cookies, query) => {
        const link = await started();

        const response = await request(app.getHttpServer())
          .get('/connections/google/callback')
          .query({ state: link.state, ...query })
          .set('Cookie', cookies(link))
          .expect(302);

        expect(response.headers.location).toBe(
          'https://auth.sloboda.fr/famille?google=failed',
        );
        expect(h.connections.rows.size).toBe(0);
      },
    );

    it('redirects to failed rather than erroring when something throws', async () => {
      const link = await started();
      h.google.exchangeCode = () => Promise.reject(new Error('boom'));

      const response = await request(app.getHttpServer())
        .get('/connections/google/callback')
        .query({ code: 'c', state: link.state })
        .set('Cookie', [link.cookie, 'auth_session=owner'])
        .expect(302);

      expect(response.headers.location).toContain('google=failed');
    });

    it('ignores repeated or non-string query parameters', async () => {
      await request(app.getHttpServer())
        .get('/connections/google/callback?code=a&code=b&state[x]=1')
        .expect(302)
        .expect('Location', /google=failed/);
    });
  });

  it('DELETE /connections/google unlinks (204), not cross-site, not for a child', async () => {
    await h.seed();
    await request(app.getHttpServer())
      .delete('/connections/google')
      .set('x-user', 'owner')
      .set('Sec-Fetch-Site', 'same-site')
      .expect(403);
    await request(app.getHttpServer())
      .delete('/connections/google')
      .set('x-user', 'child')
      .set('Sec-Fetch-Site', 'same-origin')
      .expect(403);
    await request(app.getHttpServer())
      .delete('/connections/google')
      .set('x-user', 'adult')
      .set('Sec-Fetch-Site', 'same-origin')
      .expect(204);
    expect(h.connections.rows.size).toBe(0);
  });

  describe('POST /connections/google/token', () => {
    const body = {
      client_id: 'app',
      client_secret: CLIENT_SECRET,
      family_id: 'f1',
    };

    it('answers the token, never cached, with the documented shape', async () => {
      const connection = await h.seed();

      const response = await request(app.getHttpServer())
        .post('/connections/google/token')
        .send(body)
        .expect(200);

      expect(response.body).toEqual({
        access_token: 'access-1',
        expires_at: expect.any(String),
        connection_id: connection.id,
      });
      expect(response.headers['cache-control']).toBe('no-store');
    });

    it.each([
      ['wrong secret', { client_secret: 'no' }, 401, undefined],
      ['unknown family', { family_id: 'ghost' }, 404, 'NOT_CONNECTED'],
    ])('%s', async (_name, override, status, code) => {
      await h.seed();

      const response = await request(app.getHttpServer())
        .post('/connections/google/token')
        .send({ ...body, ...override })
        .expect(status);

      expect(response.body.code).toBe(code);
    });

    it('rejects a body with a missing or non-string field (400)', async () => {
      await request(app.getHttpServer())
        .post('/connections/google/token')
        .send({ client_id: 'app', client_secret: CLIENT_SECRET })
        .expect(400);
      await request(app.getHttpServer())
        .post('/connections/google/token')
        .send({ ...body, family_id: { $ne: 1 } })
        .expect(400);
    });

    it('409 and 502 carry their codes', async () => {
      await h.seed();
      h.google.mode = 'down';
      expect(
        (
          await request(app.getHttpServer())
            .post('/connections/google/token')
            .send(body)
            .expect(502)
        ).body.code,
      ).toBe('PROVIDER_UNAVAILABLE');
      h.google.mode = 'revoked';
      expect(
        (
          await request(app.getHttpServer())
            .post('/connections/google/token')
            .send(body)
            .expect(409)
        ).body.code,
      ).toBe('CONNECTION_EXPIRED');
    });
  });

  describe('admin: what a client may read', () => {
    const as = (user: string) => ({
      get: (path: string) =>
        request(app.getHttpServer()).get(path).set('x-user', user),
      put: (path: string) =>
        request(app.getHttpServer())
          .put(path)
          .set('x-user', user)
          .set('Sec-Fetch-Site', 'same-origin'),
      delete: (path: string) =>
        request(app.getHttpServer())
          .delete(path)
          .set('x-user', user)
          .set('Sec-Fetch-Site', 'same-origin'),
    });

    it('lists, allows and withdraws, idempotently', async () => {
      await h.permissions.revoke('app', 'google-calendar.events');
      await h.permissions.revoke('app', 'cookidoo.read');
      expect(
        (await as('admin').get('/admin/clients/app/connections').expect(200))
          .body,
      ).toEqual([]);

      await as('admin')
        .put('/admin/clients/app/connections/google-calendar.events')
        .expect(204);
      await as('admin')
        .put('/admin/clients/app/connections/google-calendar.events')
        .expect(204);
      expect(
        (await as('admin').get('/admin/clients/app/connections')).body,
      ).toEqual(['google-calendar.events']);

      await as('admin')
        .delete('/admin/clients/app/connections/google-calendar.events')
        .expect(204);
      await as('admin')
        .delete('/admin/clients/app/connections/google-calendar.events')
        .expect(204);
      expect(
        (await as('admin').get('/admin/clients/app/connections')).body,
      ).toEqual([]);
      await as('admin')
        .put('/admin/clients/app/connections/cookidoo.read')
        .expect(204);
      expect(
        (await as('admin').get('/admin/clients/app/connections')).body,
      ).toEqual(['cookidoo.read']);
    });

    it('400 for an unknown capability, 404 for an unknown client, 403 for a non admin', async () => {
      const statuses = [
        (await as('admin').put('/admin/clients/app/connections/calendar.write'))
          .status,
        (
          await as('admin').put(
            '/admin/clients/ghost/connections/google-calendar.events',
          )
        ).status,
        (
          await as('owner').put(
            '/admin/clients/app/connections/google-calendar.events',
          )
        ).status,
        (await as('owner').get('/admin/clients/app/connections')).status,
      ];

      expect(statuses).toEqual([400, 404, 403, 403]);
    });
  });
});
