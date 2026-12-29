import { CanActivate, ExecutionContext, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AccessRevocation } from '../../application/access/access-revocation';
import { EffectiveClientAccess } from '../../application/access/effective-client-access';
import {
  AttachClientUseCase,
  CreateFamilyUseCase,
  DetachClientUseCase,
  DissolveFamilyUseCase,
  ListClientFamilyAccessUseCase,
  ListFamiliesUseCase,
} from '../../application/family/admin-families.use-cases';
import {
  AcceptInvitationUseCase,
  CancelInvitationUseCase,
  DeclineInvitationUseCase,
  InviteMemberUseCase,
} from '../../application/family/family-invitations.use-cases';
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
import { FamilyInvitationRepository } from '../../domain/family/family-invitation.repository';
import { FamilyRepository } from '../../domain/family/family.repository';
import { EmailSender } from '../../domain/shared/email-sender';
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
      InviteMemberUseCase,
      CancelInvitationUseCase,
      ChangeMemberRoleUseCase,
      RemoveMemberUseCase,
      LeaveFamilyUseCase,
      AcceptInvitationUseCase,
      DeclineInvitationUseCase,
      ListFamiliesUseCase,
      CreateFamilyUseCase,
      DissolveFamilyUseCase,
      AttachClientUseCase,
      DetachClientUseCase,
      ListClientFamilyAccessUseCase,
      { provide: FamilyRepository, useValue: h.families },
      { provide: FamilyInvitationRepository, useValue: h.invitations },
      { provide: ClientRepository, useValue: h.clients },
      { provide: UserRepository, useValue: h.users },
      { provide: EmailSender, useValue: h.emailSender },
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
    expect(response.body.invitations).toEqual([]);
    expect(JSON.stringify(response.body)).not.toContain('@');
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('answers 403 without a session', async () => {
    await request(app.getHttpServer()).get('/families/mine').expect(403);
  });

  it('refuses a mutation that is not same-origin (CSRF)', async () => {
    await request(app.getHttpServer())
      .post('/families/mine/invitations')
      .set('x-user', 'owner')
      .set('Sec-Fetch-Site', 'same-site')
      .send({ email: 'n@example.com', name: 'N', role: 'child' })
      .expect(403);
  });

  it('invites: 201, same answer for a known and an unknown address', async () => {
    const known = await expectStatus(
      as('owner')
        .send('post', '/families/mine/invitations')
        .send({ email: 'outsider@example.com', name: 'Xavier', role: 'adult' }),
      201,
    );
    const unknown = await expectStatus(
      as('owner')
        .send('post', '/families/mine/invitations')
        .send({ email: 'nobody@example.com', name: 'Xavier', role: 'adult' }),
      201,
    );

    expect(Object.keys(known.body as object).sort()).toEqual(
      Object.keys(unknown.body as object).sort(),
    );
    expect(known.body).toMatchObject({ role: 'adult', name: 'Xavier' });
  });

  it('rejects bad invitations as 400 and non-owners as 403', async () => {
    const invite = (user: string, body: object) =>
      as(user).send('post', '/families/mine/invitations').send(body);

    const statuses = [
      (await invite('owner', { email: 'nope', name: 'N', role: 'adult' }))
        .status,
      (
        await invite('owner', {
          email: 'n@example.com',
          name: 'N',
          role: 'owner',
        })
      ).status,
      (
        await invite('adult', {
          email: 'n@example.com',
          name: 'N',
          role: 'child',
        })
      ).status,
    ];

    expect(statuses).toEqual([400, 400, 403]);
  });

  it('runs the whole invitation: invite, see it, accept, then leave', async () => {
    await expectStatus(
      as('owner')
        .send('post', '/families/mine/invitations')
        .send({ email: 'outsider@example.com', name: 'Xavier', role: 'adult' }),
      201,
    );

    const before = await expectStatus(
      as('outsider').get('/families/mine'),
      200,
    );
    expect(before.body.family).toBeNull();
    expect(before.body.invitations).toEqual([
      expect.objectContaining({
        familyName: 'Les Dupont',
        invitedBy: 'Olivia',
        role: 'adult',
      }),
    ]);
    const id = (before.body.invitations as { id: string }[])[0].id;

    const accepted = await expectStatus(
      as('outsider').send('post', `/families/invitations/${id}/accept`),
      200,
    );
    expect(accepted.body.myRole).toBe('adult');
    await expectStatus(
      as('outsider').send('post', `/families/invitations/${id}/accept`),
      404,
    );

    await expectStatus(
      as('outsider').send('post', '/families/mine/leave'),
      204,
    );
    expect((await as('outsider').get('/families/mine')).body.family).toBeNull();
  });

  it('answers 404 to someone else trying to accept or decline', async () => {
    const sent = await as('owner')
      .send('post', '/families/mine/invitations')
      .send({ email: 'outsider@example.com', name: 'Xavier', role: 'adult' });
    const id = (sent.body as { id: string }).id;

    const statuses = [
      (await as('child').send('post', `/families/invitations/${id}/accept`))
        .status,
      (await as('child').send('post', `/families/invitations/${id}/decline`))
        .status,
      (await as('outsider').send('post', `/families/invitations/${id}/decline`))
        .status,
    ];

    expect(statuses).toEqual([404, 404, 204]);
  });

  it('owner: rename, change role, remove, cancel', async () => {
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
      as('owner').send('delete', '/families/mine/invitations/ghost'),
      404,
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

    it('lists, creates, attaches, detaches and dissolves', async () => {
      const list = await expectStatus(as('admin').get('/admin/families'), 200);
      expect(list.body).toEqual([
        {
          id: 'f1',
          name: 'Les Dupont',
          ownerUserId: 'owner',
          memberCount: 3,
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
