import { CanActivate, ExecutionContext, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AccessRevocation } from '../../application/access/access-revocation';
import { EffectiveClientAccess } from '../../application/access/effective-client-access';
import {
  AddOrChangeFamilyMemberUseCase,
  AdminRemoveFamilyMemberUseCase,
  AttachClientUseCase,
  CreateFamilyUseCase,
  DetachClientUseCase,
  DissolveFamilyUseCase,
  ListClientFamilyAccessUseCase,
  ListFamiliesUseCase,
} from '../../application/family/admin-families.use-cases';
import { FamilyViewBuilder } from '../../application/family/family-view';
import { GetMyFamilyUseCase } from '../../application/family/get-my-family.use-case';
import {
  ChangeMemberRoleUseCase,
  LeaveFamilyUseCase,
  RemoveMemberUseCase,
  RenameFamilyUseCase,
} from '../../application/family/manage-family.use-cases';
import { connectionHarness } from '../../application/test/connection-harness';
import { ConnectionDisposal } from '../../application/connection/connection-disposal';
import { ClientRepository } from '../../domain/client/client.repository';
import { FamilyRepository } from '../../domain/family/family.repository';
import { UserRepository } from '../../domain/user/user.repository';
import { AdminFamiliesController } from './controllers/admin-families.controller';
import { FamiliesController } from './controllers/families.controller';
import { AdminGuard } from './guards/admin.guard';
import { SameOriginGuard } from './guards/same-origin.guard';
import { SessionAuthGuard, SessionRequest } from './guards/session-auth.guard';

/** Stands for the session cookie: `x-user: <id>` signs that user in, nothing else does. */
class HeaderSession implements CanActivate {
  constructor(private readonly users: Record<string, boolean>) {}
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<SessionRequest>();
    const id = req.headers['x-user'];
    if (typeof id !== 'string' || !(id in this.users)) {
      return false;
    }
    req.user = {
      id,
      email: `${id}@example.com`,
      name: id,
      isAdmin: this.users[id],
    };
    return true;
  }
}

async function createApp() {
  const h = await connectionHarness();
  const moduleRef = await Test.createTestingModule({
    controllers: [FamiliesController, AdminFamiliesController],
    providers: [
      GetMyFamilyUseCase,
      RenameFamilyUseCase,
      ChangeMemberRoleUseCase,
      RemoveMemberUseCase,
      LeaveFamilyUseCase,
      ListFamiliesUseCase,
      CreateFamilyUseCase,
      DissolveFamilyUseCase,
      AttachClientUseCase,
      DetachClientUseCase,
      AddOrChangeFamilyMemberUseCase,
      AdminRemoveFamilyMemberUseCase,
      ListClientFamilyAccessUseCase,
      { provide: FamilyRepository, useValue: h.families },
      { provide: ClientRepository, useValue: h.clients },
      { provide: UserRepository, useValue: h.users },
      { provide: FamilyViewBuilder, useValue: h.viewBuilder },
      { provide: AccessRevocation, useValue: h.revocation },
      { provide: ConnectionDisposal, useValue: h.disposal },
      { provide: EffectiveClientAccess, useValue: h.clientAccess },
      SameOriginGuard,
      {
        provide: ConfigService,
        useValue: new ConfigService({
          AUTH_BASE_URL: 'https://auth.sloboda.fr',
        }),
      },
    ],
  })
    .overrideGuard(SessionAuthGuard)
    .useValue(
      new HeaderSession({
        owner: false,
        adult: false,
        child: false,
        outsider: false,
        admin: true,
      }),
    )
    .overrideGuard(AdminGuard)
    .useValue({
      canActivate: (context: ExecutionContext) =>
        context.switchToHttp().getRequest<SessionRequest>().user?.isAdmin ===
        true,
    })
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.init();
  return { app, h };
}

/** Awaits a request and asserts its status in the test itself, then hands the response back. */
async function expectStatus(req: request.Test, status: number) {
  const response = await req;
  expect(response.status).toBe(status);
  return response;
}

describe('families HTTP', () => {
  let app: NestExpressApplication;
  let h: Awaited<ReturnType<typeof connectionHarness>>;

  beforeEach(async () => {
    ({ app, h } = await createApp());
  });
  afterEach(async () => {
    await app.close();
  });

  const as = (id: string) => ({
    get: (path: string) =>
      request(app.getHttpServer()).get(path).set('x-user', id),
    send: (method: 'post' | 'patch' | 'delete' | 'put', path: string) => {
      const server = app.getHttpServer();
      const call = {
        post: () => request(server).post(path),
        patch: () => request(server).patch(path),
        delete: () => request(server).delete(path),
        put: () => request(server).put(path),
      }[method]();
      return call.set('x-user', id).set('Sec-Fetch-Site', 'same-origin');
    },
  });

  it('GET /families/mine answers the family, without any member e-mail, never cached', async () => {
    const response = await expectStatus(as('adult').get('/families/mine'), 200);

    expect(response.body.family).toMatchObject({
      id: 'f1',
      myRole: 'adult',
      apps: [{ name: 'Mon appli', url: 'https://app.example.com' }],
    });
    expect(response.body).not.toHaveProperty('invitations');
    expect(response.body.family).not.toHaveProperty('pendingInvitations');
    expect(JSON.stringify(response.body)).not.toContain('@');
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('answers 403 without a session', async () => {
    await request(app.getHttpServer()).get('/families/mine').expect(403);
  });

  it('refuses a mutation that is not same-origin (CSRF)', async () => {
    await request(app.getHttpServer())
      .patch('/families/mine')
      .set('x-user', 'owner')
      .set('Sec-Fetch-Site', 'same-site')
      .send({ name: 'Autre' })
      .expect(403);
  });

  it('the invitation routes are gone', async () => {
    expect(
      (await as('owner').send('post', '/families/mine/invitations')).status,
    ).toBe(404);
    expect(
      (await as('owner').send('post', '/families/invitations/x/accept')).status,
    ).toBe(404);
  });

  it('owner: rename, change role, remove', async () => {
    await expectStatus(
      as('owner').send('patch', '/families/mine').send({ name: 'Les Martin' }),
      200,
    );
    const changed = await expectStatus(
      as('owner')
        .send('patch', '/families/mine/members/child')
        .send({ role: 'adult' }),
      200,
    );
    expect(
      (changed.body.members as { userId: string; role: string }[]).find(
        (m) => m.userId === 'child',
      )?.role,
    ).toBe('adult');
    await expectStatus(
      as('owner')
        .send('patch', '/families/mine/members/owner')
        .send({ role: 'adult' }),
      409,
    );
    await expectStatus(
      as('owner').send('delete', '/families/mine/members/adult'),
      204,
    );
    await expectStatus(
      as('owner').send('delete', '/families/mine/members/owner'),
      409,
    );
    await expectStatus(
      as('child').send('delete', '/families/mine/members/adult'),
      403,
    );
  });

  it('the owner cannot leave (409) and someone with no family gets 404', async () => {
    expect(
      (await as('owner').send('post', '/families/mine/leave')).status,
    ).toBe(409);
    await expectStatus(
      as('outsider').send('post', '/families/mine/leave'),
      404,
    );
  });

  describe('administration', () => {
    it('is reserved to admins', async () => {
      expect((await as('owner').get('/admin/families')).status).toBe(403);
      await expectStatus(
        as('owner').send('post', '/admin/families').send({}),
        403,
      );
    });

    it('adds, changes and removes members', async () => {
      const put = (path: string, role: string) =>
        as('admin').send('put', path).send({ role });
      await expectStatus(
        put('/admin/families/f1/members/outsider', 'child'),
        204,
      );
      await expectStatus(
        put('/admin/families/f1/members/outsider', 'adult'),
        204,
      );
      expect((await h.families.findMembership('outsider'))?.role).toBe('adult');
      await expectStatus(
        put('/admin/families/f1/members/outsider', 'owner'),
        400,
      );
      await expectStatus(put('/admin/families/f1/members/outsider', 'x'), 400);
      await expectStatus(
        put('/admin/families/nope/members/outsider', 'adult'),
        404,
      );
      await expectStatus(put('/admin/families/f1/members/ghost', 'adult'), 404);
      const conflict = await expectStatus(
        put('/admin/families/f1/members/owner', 'adult'),
        409,
      );
      expect(conflict.body.code).toBe('OWNER_IMMUTABLE');
      await expectStatus(
        as('owner')
          .send('put', '/admin/families/f1/members/outsider')
          .send({ role: 'child' }),
        403,
      );
      await expectStatus(
        as('admin').send('delete', '/admin/families/f1/members/outsider'),
        204,
      );
      await expectStatus(
        as('admin').send('delete', '/admin/families/f1/members/outsider'),
        404,
      );
      await expectStatus(
        as('admin').send('delete', '/admin/families/f1/members/owner'),
        409,
      );
    });

    it('adds a screen (and only then), which the owner sees and removes but cannot change', async () => {
      const put = (path: string, role: string) =>
        as('admin').send('put', path).send({ role });
      await expectStatus(
        put('/admin/families/f1/members/outsider', 'screen'),
        204,
      );
      await expectStatus(
        put('/admin/families/f1/members/outsider', 'screen'),
        204,
      );
      const toAdult = await expectStatus(
        put('/admin/families/f1/members/outsider', 'adult'),
        409,
      );
      const toScreen = await expectStatus(
        put('/admin/families/f1/members/child', 'screen'),
        409,
      );
      const ownerChange = await expectStatus(
        as('owner')
          .send('patch', '/families/mine/members/outsider')
          .send({ role: 'child' }),
        409,
      );
      await expectStatus(
        as('owner')
          .send('patch', '/families/mine/members/child')
          .send({ role: 'screen' }),
        400,
      );
      const view = await expectStatus(as('owner').get('/families/mine'), 200);
      const asScreen = await expectStatus(
        as('outsider').get('/families/mine'),
        200,
      );
      await expectStatus(
        as('outsider').send('post', '/families/mine/leave'),
        403,
      );

      expect([
        toAdult.body.code,
        toScreen.body.code,
        ownerChange.body.code,
      ]).toEqual([
        'SCREEN_ROLE_FIXED',
        'SCREEN_ROLE_FIXED',
        'SCREEN_ROLE_FIXED',
      ]);
      const members = view.body.family.members as {
        userId: string;
        role: string;
      }[];
      expect(members.at(-1)).toMatchObject({
        userId: 'outsider',
        role: 'screen',
      });
      expect(asScreen.body.family.myRole).toBe('screen');
      await expectStatus(
        as('owner').send('delete', '/families/mine/members/outsider'),
        204,
      );
    });

    it('answers 409 ALREADY_IN_FAMILY for a user of another family', async () => {
      await expectStatus(
        as('admin')
          .send('post', '/admin/families')
          .send({ name: 'Les Martin', ownerUserId: 'outsider' }),
        201,
      );
      const response = await expectStatus(
        as('admin')
          .send('put', '/admin/families/f1/members/outsider')
          .send({ role: 'adult' }),
        409,
      );
      expect(response.body.code).toBe('ALREADY_IN_FAMILY');
    });

    it('lists, creates, attaches, detaches and dissolves', async () => {
      const list = await expectStatus(as('admin').get('/admin/families'), 200);
      expect(list.body).toEqual([
        {
          id: 'f1',
          name: 'Les Dupont',
          ownerUserId: 'owner',
          members: [
            { userId: 'owner', role: 'owner' },
            { userId: 'adult', role: 'adult' },
            { userId: 'child', role: 'child' },
          ],
          clientIds: ['app'],
        },
      ]);
      await expectStatus(
        as('admin')
          .send('post', '/admin/families')
          .send({ name: 'Les Martin', ownerUserId: 'outsider' }),
        201,
      );
      await expectStatus(
        as('admin')
          .send('post', '/admin/families')
          .send({ name: 'X', ownerUserId: 'outsider' }),
        409,
      );
      await expectStatus(
        as('admin')
          .send('post', '/admin/families')
          .send({ name: 'X', ownerUserId: 'ghost' }),
        404,
      );
      await expectStatus(
        as('admin').send('put', '/admin/families/f1/clients/other'),
        204,
      );
      await expectStatus(
        as('admin').send('put', '/admin/families/f1/clients/other'),
        204,
      );
      await expectStatus(
        as('admin').send('delete', '/admin/families/f1/clients/other'),
        204,
      );
      await expectStatus(
        as('admin').send('delete', '/admin/families/f1/clients/other'),
        204,
      );
      expect(
        (await as('admin').send('delete', '/admin/families/f1')).status,
      ).toBe(204);
      expect(
        (await as('admin').send('delete', '/admin/families/f1')).status,
      ).toBe(404);
      expect(h.notifier.calls.length).toBeGreaterThan(0);
    });
  });
});
