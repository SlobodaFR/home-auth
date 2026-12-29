import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccessRevocation } from '../../application/access/access-revocation';
import { EffectiveClientAccess } from '../../application/access/effective-client-access';
import { randomBytes } from 'node:crypto';
import { ConnectionDisposal } from '../../application/connection/connection-disposal';
import { MemberConnection } from '../../domain/connection/member-connection';
import {
  GoogleTokenBroker,
  memberSecretAad,
} from '../../application/connection/google-token-broker';
import { FakeGoogleOAuth } from '../../application/test/connection-harness';
import { AesGcmSecretBox } from '../connections/aes-gcm-secret-box';
import { TypeOrmConnectionRepository } from './repositories/typeorm-connection.repository';
import { TypeOrmMemberConnectionRepository } from './repositories/typeorm-member-connection.repository';
import { AddOrChangeFamilyMemberUseCase } from '../../application/family/admin-families.use-cases';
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
import { FamilyRepository } from '../../domain/family/family.repository';
import { Family } from '../../domain/family/family';
import { hashSecret, hashToken } from '../../domain/shared/hash';
import { User } from '../../domain/user/user';
import { serializedTypeOrmRoot } from '../../test-support/serialized-typeorm';
import { ENTITIES } from './entities';
import { MIGRATIONS } from './migrations';
import { TypeOrmAuthorizationCodeRepository } from './repositories/typeorm-authorization-code.repository';
import { TypeOrmClientRepository } from './repositories/typeorm-client.repository';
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
      TypeOrmConnectionRepository,
      TypeOrmMemberConnectionRepository,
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
  for (const id of ['owner', 'kid', 'other']) {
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
  await families.addMember('f1', 'kid', 'child');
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
  const connections = moduleRef.get(TypeOrmConnectionRepository);
  const memberConnections = moduleRef.get(TypeOrmMemberConnectionRepository);
  const google = new FakeGoogleOAuth();
  const secretBox = new AesGcmSecretBox(randomBytes(32));
  const disposal = new ConnectionDisposal(
    connections,
    memberConnections,
    families,
    google,
    secretBox,
    new GoogleTokenBroker(connections, memberConnections, google, secretBox),
  );
  const remove = new RemoveMemberUseCase(
    families,
    new AccessRevocation(clients, refreshTokens, notifier, clientAccess),
    disposal,
  );
  const setMember = new AddOrChangeFamilyMemberUseCase(families, users);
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
    setMember,
    refresh: doRefresh,
    exchange,
    codes,
    clientAccess,
    clients,
    memberConnections,
    secretBox,
    google,
  };
}

describe('removing a family member while they refresh', () => {
  it('on real SQLite the member connection is read, cascaded away and revoked when alone', async () => {
    const ctx = await setup();
    await ctx.memberConnections.replace(
      MemberConnection.create({
        id: 'm1',
        userId: 'kid',
        provider: 'google',
        status: 'connected',
        encryptedSecret: ctx.secretBox.encrypt(
          'REFRESH-KID',
          memberSecretAad('m1'),
        ),
        createdAt: new Date(),
      }),
    );

    await ctx.remove.execute('owner', 'kid');

    expect(await ctx.memberConnections.findById('m1')).toBeNull();
    expect(ctx.google.revoked).toEqual(['REFRESH-KID']);
    await ctx.moduleRef.close();
  });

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

describe('changing, re-adding and adding family members concurrently', () => {
  it('a role change held after its read loses to the removal: a clean 409, the member stays removed', async () => {
    const ctx = await setup();
    const setRole: FamilyRepository['setRole'] = ctx.families.setRole.bind(
      ctx.families,
    );
    const held = gate();
    const reachedSetRole = gate();
    vi.spyOn(ctx.families, 'setRole').mockImplementation(async (...args) => {
      reachedSetRole.release();
      await held.opened;
      return setRole(...args);
    });

    const changing = ctx.setMember.execute('f1', 'kid', 'adult');
    await reachedSetRole.opened;
    await ctx.remove.execute('owner', 'kid');
    held.release();

    await expect(changing).rejects.toMatchObject({
      response: { code: 'MEMBERSHIP_CHANGED' },
    });
    expect(await ctx.families.findMembership('kid')).toBeNull();
    expect(await ctx.refreshTokens.findAllForUser('kid')).toEqual([]);
    await ctx.moduleRef.close();
  });

  it('a member added back while the cut-off runs keeps their refresh tokens and gets no webhook', async () => {
    const ctx = await setup();
    const removeMember: FamilyRepository['removeMember'] =
      ctx.families.removeMember.bind(ctx.families);
    const held = gate();
    const removed = gate();
    vi.spyOn(ctx.families, 'removeMember').mockImplementation(
      async (...args) => {
        const result = await removeMember(...args);
        removed.release();
        await held.opened;
        return result;
      },
    );

    const removing = ctx.remove.execute('owner', 'kid');
    await removed.opened;
    await ctx.setMember.execute('f1', 'kid', 'child');
    held.release();
    await removing;

    expect(await ctx.families.findMembership('kid')).not.toBeNull();
    expect(await ctx.refreshTokens.findAllForUser('kid')).toHaveLength(1);
    expect(ctx.notifier.calls).toEqual([]);
    await ctx.moduleRef.close();
  });

  it('two simultaneous adds of the same user to the same family both succeed, with one membership', async () => {
    const ctx = await setup();
    await ctx.families.removeMember('f1', 'kid');

    await Promise.all([
      ctx.setMember.execute('f1', 'kid', 'child'),
      ctx.setMember.execute('f1', 'kid', 'adult'),
    ]);

    expect(
      (await ctx.families.findAllMembers()).filter((m) => m.userId === 'kid'),
    ).toHaveLength(1);
    await ctx.moduleRef.close();
  });

  it('two simultaneous adds of the same user to two families: one wins, the other is 409 ALREADY_IN_FAMILY', async () => {
    const ctx = await setup();
    await ctx.families.removeMember('f1', 'kid');
    await ctx.families.createWithOwner(
      Family.create({ id: 'f2', name: 'Autres' }),
      'other',
    );

    const results = await Promise.allSettled([
      ctx.setMember.execute('f1', 'kid', 'child'),
      ctx.setMember.execute('f2', 'kid', 'child'),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    const lost = results.find((r) => r.status === 'rejected');
    expect(lost?.reason).toMatchObject({
      response: { code: 'ALREADY_IN_FAMILY' },
    });
    expect(
      (await ctx.families.findAllMembers()).filter((m) => m.userId === 'kid'),
    ).toHaveLength(1);
    await ctx.moduleRef.close();
  });
});
