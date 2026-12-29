import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccessRevocation } from '../../application/access/access-revocation';
import { EffectiveClientAccess } from '../../application/access/effective-client-access';
import { RemoveMemberUseCase } from '../../application/family/manage-family.use-cases';
import { RefreshTokenUseCase } from '../../application/auth/refresh-token.use-case';
import {
  FakeFeatureFlags,
  FakeTelemetry,
  FakeTokenService,
  FakeWebhookNotifier,
  InMemoryClientAccessRepository,
} from '../../application/test/in-memory-repositories';
import { ExchangeCodeUseCase } from '../../application/auth/exchange-code.use-case';
import { AuthorizationCode } from '../../domain/auth/authorization-code';
import { RefreshToken } from '../../domain/auth/refresh-token';
import { RefreshTokenRepository } from '../../domain/auth/refresh-token.repository';
import { Client } from '../../domain/client/client';
import { Family } from '../../domain/family/family';
import { FamilyInvitation } from '../../domain/family/family-invitation';
import { hashSecret, hashToken } from '../../domain/shared/hash';
import { User } from '../../domain/user/user';
import { serializedTypeOrmRoot } from '../../test-support/serialized-typeorm';
import { ENTITIES } from './entities';
import { MIGRATIONS } from './migrations';
import { TypeOrmAuthorizationCodeRepository } from './repositories/typeorm-authorization-code.repository';
import { TypeOrmClientRepository } from './repositories/typeorm-client.repository';
import { TypeOrmFamilyInvitationRepository } from './repositories/typeorm-family-invitation.repository';
import { TypeOrmFamilyRepository } from './repositories/typeorm-family.repository';
import { TypeOrmRefreshTokenRepository } from './repositories/typeorm-refresh-token.repository';
import { TypeOrmUserRepository } from './repositories/typeorm-user.repository';

/**
 * A member removed from a family while their refresh is in flight (real SQLite repositories).
 * The removal drops the membership first, then the refresh tokens, then notifies: whatever the
 * interleaving, the member ends with no usable refresh token for the client.
 */
const SECRET = 's3cret';
const RAW_REFRESH = 'raw-refresh';

function gate() {
  let release!: () => void;
  const opened = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { opened, release };
}

async function setup() {
  const moduleRef = await Test.createTestingModule({
    imports: [
      serializedTypeOrmRoot({
        type: 'better-sqlite3',
        database: ':memory:',
        entities: ENTITIES,
        migrations: MIGRATIONS,
        migrationsRun: true,
      }),
      TypeOrmModule.forFeature(ENTITIES),
    ],
    providers: [
      TypeOrmClientRepository,
      TypeOrmUserRepository,
      TypeOrmRefreshTokenRepository,
      TypeOrmAuthorizationCodeRepository,
      TypeOrmFamilyRepository,
      TypeOrmFamilyInvitationRepository,
    ],
  }).compile();
  const clients = moduleRef.get(TypeOrmClientRepository);
  const users = moduleRef.get(TypeOrmUserRepository);
  const refreshTokens = moduleRef.get(TypeOrmRefreshTokenRepository);
  const codes = moduleRef.get(TypeOrmAuthorizationCodeRepository);
  const families = moduleRef.get(TypeOrmFamilyRepository);
  const notifier = new FakeWebhookNotifier();
  const clientAccess = new EffectiveClientAccess(
    new InMemoryClientAccessRepository(),
    families,
  );
  for (const id of ['owner', 'kid']) {
    await users.save(
      User.create({
        id,
        email: `${id}@example.com`,
        name: id,
        avatarKey: null,
        isAdmin: false,
        createdAt: new Date(),
      }),
    );
  }
  await clients.save(
    Client.create({
      id: 'app',
      name: 'App',
      clientSecretHash: await hashSecret(SECRET),
      redirectUris: ['https://app.example.com/cb'],
      logoutWebhookUrl: 'https://app.example.com/hook',
      webhookSecret: 'whsec',
      createdAt: new Date(),
    }),
  );
  await families.createWithOwner(
    Family.create({ id: 'f1', name: 'Dupont' }),
    'owner',
  );
  await families.attachClient('f1', 'app');
  // The kid joins the way a real one does: invitation, then acceptance.
  const invitations = moduleRef.get(TypeOrmFamilyInvitationRepository);
  const invitation = FamilyInvitation.issue({
    id: 'inv-kid',
    familyId: 'f1',
    email: 'kid@example.com',
    name: 'kid',
    role: 'child',
    invitedByUserId: 'owner',
  });
  await invitations.replacePending(invitation);
  await invitations.accept(invitation, 'kid', new Date());
  await refreshTokens.save(
    RefreshToken.issue({
      id: 'rt-1',
      tokenHash: hashToken(RAW_REFRESH),
      userId: 'kid',
      clientId: 'app',
      createdAt: new Date(),
      familyId: 'fam-1',
    }),
  );
  const refresh = new RefreshTokenUseCase(
    clients,
    refreshTokens,
    users,
    new FakeTokenService(),
    new FakeTelemetry(),
    new FakeFeatureFlags(),
    clientAccess,
  );
  const remove = new RemoveMemberUseCase(
    families,
    new AccessRevocation(clients, refreshTokens, notifier, clientAccess),
  );
  const exchange = new ExchangeCodeUseCase(
    clients,
    codes,
    refreshTokens,
    users,
    new FakeTokenService(),
    new FakeTelemetry(),
    new FakeFeatureFlags(),
    clientAccess,
  );
  const doRefresh = (token = RAW_REFRESH) =>
    refresh.execute({
      refreshToken: token,
      clientId: 'app',
      clientSecret: SECRET,
    });
  return {
    moduleRef,
    families,
    refreshTokens,
    notifier,
    remove,
    refresh: doRefresh,
    exchange,
    codes,
    clientAccess,
  };
}

describe('removing a family member while they refresh', () => {
  it('a code exchange held before storing its token loses to the removal: no login survives', async () => {
    const ctx = await setup();
    await ctx.codes.save(
      AuthorizationCode.issue({
        codeHash: hashToken('raw-code'),
        userId: 'kid',
        clientId: 'app',
        redirectUri: 'https://app.example.com/cb',
      }),
    );
    const save: RefreshTokenRepository['save'] = ctx.refreshTokens.save.bind(
      ctx.refreshTokens,
    );
    const held = gate();
    const reachedSave = gate();
    vi.spyOn(ctx.refreshTokens, 'save').mockImplementation(async (token) => {
      reachedSave.release();
      await held.opened;
      await save(token);
    });

    const exchanging = ctx.exchange.execute({
      code: 'raw-code',
      clientId: 'app',
      clientSecret: SECRET,
      redirectUri: 'https://app.example.com/cb',
    });
    await reachedSave.opened;
    await ctx.remove.execute('owner', 'kid');
    held.release();

    await expect(exchanging).rejects.toThrow('Invalid authorization code');
    expect(await ctx.refreshTokens.findAllForUser('kid')).toEqual([]);
    await ctx.moduleRef.close();
  });

  it('a refresh held after its access check loses to the removal: 401, no token left', async () => {
    const ctx = await setup();
    const markRotated: RefreshTokenRepository['markRotated'] =
      ctx.refreshTokens.markRotated.bind(ctx.refreshTokens);
    const held = gate();
    const reachedRotation = gate();
    vi.spyOn(ctx.refreshTokens, 'markRotated').mockImplementation(
      async (...args) => {
        reachedRotation.release();
        await held.opened;
        return markRotated(...args);
      },
    );

    const refresh = ctx.refresh();
    // The refresh passed the access check (kid is a member) and waits to rotate.
    await reachedRotation.opened;
    await ctx.remove.execute('owner', 'kid');
    held.release();

    await expect(refresh).rejects.toThrow('Invalid refresh token');
    expect(await ctx.refreshTokens.findAllForUser('kid')).toEqual([]);
    expect(await ctx.clientAccess.hasAccess('kid', 'app')).toBe(false);
    expect(ctx.notifier.calls).toHaveLength(1);
    await ctx.moduleRef.close();
  });

  it('a refresh that already rotated and is about to store its new token cannot leave one behind', async () => {
    const ctx = await setup();
    const save: RefreshTokenRepository['save'] = ctx.refreshTokens.save.bind(
      ctx.refreshTokens,
    );
    const held = gate();
    const reachedSave = gate();
    vi.spyOn(ctx.refreshTokens, 'save').mockImplementation(async (token) => {
      reachedSave.release();
      await held.opened;
      await save(token);
    });

    const refresh = ctx.refresh();
    await reachedSave.opened;
    await ctx.remove.execute('owner', 'kid');
    held.release();

    await expect(refresh).rejects.toThrow('Invalid refresh token');
    expect(await ctx.refreshTokens.findAllForUser('kid')).toEqual([]);
    await ctx.moduleRef.close();
  });

  it('after the removal, the old refresh token is refused', async () => {
    const ctx = await setup();

    await ctx.remove.execute('owner', 'kid');

    await expect(ctx.refresh()).rejects.toThrow('Invalid refresh token');
    await ctx.moduleRef.close();
  });

  it('natural interleaving: whoever wins, nothing usable remains', async () => {
    const ctx = await setup();

    const results = await Promise.allSettled([
      ctx.refresh(),
      ctx.remove.execute('owner', 'kid'),
    ]);

    expect(results[1].status).toBe('fulfilled');
    expect(await ctx.refreshTokens.findAllForUser('kid')).toEqual([]);
    // Whatever the refresh returned, it must not be usable afterwards.
    const afterwards =
      results[0].status === 'fulfilled'
        ? await ctx.refresh(results[0].value.refreshToken).then(
            () => 'usable' as const,
            () => 'refused' as const,
          )
        : ('refused' as const);
    expect(afterwards).toBe('refused');
    await ctx.moduleRef.close();
  });
});
