import { randomUUID } from 'crypto';
import { MagicLinkToken } from '../../domain/auth/magic-link-token';
import { hashToken } from '../../domain/shared/hash';
import { User } from '../../domain/user/user';
import { FamilyInvitation } from '../../domain/family/family-invitation';
import {
  FakeSessionService,
  FakeTelemetry,
  InMemoryFamilyInvitationRepository,
  InMemoryFamilyRepository,
  InMemoryMagicLinkTokenRepository,
  InMemoryUserRepository,
} from '../test/in-memory-repositories';
import { UserRepository } from '../../domain/user/user.repository';
import { VerifyMagicLinkUseCase } from './verify-magic-link.use-case';

describe('VerifyMagicLinkUseCase', () => {
  function createUseCase() {
    const userRepository = new InMemoryUserRepository();
    const magicLinkTokenRepository = new InMemoryMagicLinkTokenRepository();
    const sessionService = new FakeSessionService();
    const telemetry = new FakeTelemetry();
    const families = new InMemoryFamilyRepository();
    const invitations = new InMemoryFamilyInvitationRepository(families);
    const useCase = new VerifyMagicLinkUseCase(
      magicLinkTokenRepository,
      userRepository,
      sessionService,
      telemetry,
      invitations,
    );
    return {
      useCase,
      userRepository,
      magicLinkTokenRepository,
      telemetry,
      invitations,
      families,
    };
  }

  it('consumes a valid token and returns a session token', async () => {
    const { useCase, userRepository, magicLinkTokenRepository, telemetry } =
      createUseCase();
    await userRepository.save(
      User.create({
        id: 'user-1',
        email: 'alice@example.com',
        name: 'Alice',
        avatarKey: null,
        isAdmin: false,
        createdAt: new Date(),
      }),
    );
    const rawToken = 'raw-token';
    await magicLinkTokenRepository.save(
      MagicLinkToken.issue({
        id: randomUUID(),
        email: 'alice@example.com',
        tokenHash: hashToken(rawToken),
      }),
    );

    const result = await useCase.execute(rawToken);

    expect(result.userId).toBe('user-1');
    expect(result.sessionToken).toBe('session:user-1:0');
    expect(telemetry.captured).toEqual([
      {
        event: {
          name: 'login_succeeded',
          properties: { method: 'magic_link' },
        },
        userId: 'user-1',
      },
    ]);
  });

  it('embeds the current session version and does not change it', async () => {
    const { useCase, userRepository, magicLinkTokenRepository } =
      createUseCase();
    await userRepository.save(
      User.create({
        id: 'user-1',
        email: 'alice@example.com',
        name: 'Alice',
        avatarKey: null,
        isAdmin: false,
        sessionVersion: 3,
        createdAt: new Date(),
      }),
    );
    await magicLinkTokenRepository.save(
      MagicLinkToken.issue({
        id: randomUUID(),
        email: 'alice@example.com',
        tokenHash: hashToken('raw-token'),
      }),
    );

    const result = await useCase.execute('raw-token');

    expect(result.sessionToken).toBe('session:user-1:3');
    expect((await userRepository.findById('user-1'))?.sessionVersion).toBe(3);
  });

  it('rejects an unknown token', async () => {
    const { useCase, telemetry } = createUseCase();
    await expect(useCase.execute('unknown')).rejects.toThrow(
      'Lien de connexion invalide',
    );
    expect(telemetry.captured).toEqual([
      {
        event: { name: 'magic_link_failed', properties: { reason: 'invalid' } },
      },
    ]);
  });

  it('reports an expired token', async () => {
    const { useCase, magicLinkTokenRepository, telemetry } = createUseCase();
    await magicLinkTokenRepository.save(
      MagicLinkToken.issue({
        id: randomUUID(),
        email: 'alice@example.com',
        tokenHash: hashToken('old-token'),
        issuedAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
      }),
    );

    await expect(useCase.execute('old-token')).rejects.toThrow(
      'Magic link expired',
    );
    expect(telemetry.captured).toEqual([
      {
        event: { name: 'magic_link_failed', properties: { reason: 'expired' } },
      },
    ]);
  });

  it('rejects an already-consumed token', async () => {
    const { useCase, userRepository, magicLinkTokenRepository, telemetry } =
      createUseCase();
    await userRepository.save(
      User.create({
        id: 'user-1',
        email: 'alice@example.com',
        name: 'Alice',
        avatarKey: null,
        isAdmin: false,
        createdAt: new Date(),
      }),
    );
    const rawToken = 'raw-token';
    await magicLinkTokenRepository.save(
      MagicLinkToken.issue({
        id: randomUUID(),
        email: 'alice@example.com',
        tokenHash: hashToken(rawToken),
      }),
    );
    await useCase.execute(rawToken);

    await expect(useCase.execute(rawToken)).rejects.toThrow(
      'Magic link already used',
    );
    expect(telemetry.names()).toEqual(['login_succeeded', 'magic_link_failed']);
    expect(telemetry.captured[1].event).toEqual({
      name: 'magic_link_failed',
      properties: { reason: 'used' },
    });
  });

  // Two concurrent clicks on the same link: exactly one session (#20).
  it('consumes a link only once under concurrent requests', async () => {
    const { useCase, userRepository, magicLinkTokenRepository } =
      createUseCase();
    await userRepository.save(
      User.create({
        id: 'user-1',
        email: 'alice@example.com',
        name: 'Alice',
        avatarKey: null,
        isAdmin: false,
        createdAt: new Date(),
      }),
    );
    await magicLinkTokenRepository.save(
      MagicLinkToken.issue({
        id: randomUUID(),
        email: 'alice@example.com',
        tokenHash: hashToken('raw-token'),
      }),
    );

    const results = await Promise.allSettled([
      useCase.execute('raw-token'),
      useCase.execute('raw-token'),
    ]);

    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(
      1,
    );
  });
  describe('an address that is invited but has no account yet', () => {
    const RAW = 'invited-token';

    async function seedLink(
      deps: ReturnType<typeof createUseCase>,
      email = 'bob@example.com',
    ) {
      await deps.magicLinkTokenRepository.save(
        MagicLinkToken.issue({
          id: randomUUID(),
          email,
          tokenHash: hashToken(RAW),
        }),
      );
    }

    const invite = (name = 'Bob', id = 'inv-1') =>
      FamilyInvitation.issue({
        id,
        familyId: 'f1',
        email: 'bob@example.com',
        name,
        role: 'child',
        invitedByUserId: 'owner',
      });

    it('creates the account when the link is verified: not admin, named by the invitation, in no family', async () => {
      const deps = createUseCase();
      await deps.invitations.replacePending(invite());
      await seedLink(deps);
      expect(await deps.userRepository.count()).toBe(0);

      const result = await deps.useCase.execute(RAW);

      const created = await deps.userRepository.findByEmail('bob@example.com');
      expect(created).toMatchObject({ name: 'Bob', isAdmin: false });
      expect(result.userId).toBe(created?.id);
      expect(await deps.families.findMembership(result.userId)).toBeNull();
      expect((await deps.invitations.findById('inv-1'))?.status).toBe(
        'pending',
      );
    });

    it('creates no account when the invitation was cancelled after the link was requested', async () => {
      const deps = createUseCase();
      await deps.invitations.replacePending(invite());
      await seedLink(deps);
      await deps.invitations.cancel('inv-1', 'f1');

      await expect(deps.useCase.execute(RAW)).rejects.toThrow('User not found');

      expect(await deps.userRepository.count()).toBe(0);
    });

    it('creates no account when the invitation expired', async () => {
      const deps = createUseCase();
      await deps.invitations.replacePending(
        FamilyInvitation.issue({
          id: 'old',
          familyId: 'f1',
          email: 'bob@example.com',
          name: 'Bob',
          role: 'child',
          invitedByUserId: 'owner',
          now: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
        }),
      );
      await seedLink(deps);

      await expect(deps.useCase.execute(RAW)).rejects.toThrow('User not found');
      expect(await deps.userRepository.count()).toBe(0);
    });

    it('finds the account created in the meantime instead of failing or duplicating it', async () => {
      const deps = createUseCase();
      await deps.invitations.replacePending(invite());
      await seedLink(deps);
      const save: UserRepository['save'] = deps.userRepository.save.bind(
        deps.userRepository,
      );
      vi.spyOn(deps.userRepository, 'save').mockImplementationOnce(
        async (user) => {
          // Another request (a second tab) wins the insert, ours then hits the unique email.
          await save(
            User.create({
              id: 'winner',
              email: user.email,
              name: 'Bob',
              avatarKey: null,
              isAdmin: false,
              createdAt: new Date(),
            }),
          );
          throw new Error('UNIQUE constraint failed: users.email');
        },
      );

      const result = await deps.useCase.execute(RAW);

      expect(result.userId).toBe('winner');
      expect(await deps.userRepository.count()).toBe(1);
    });

    it('does not rename nor promote an account that already exists, nor put it in the family', async () => {
      const deps = createUseCase();
      await deps.invitations.replacePending(invite('Robert'));
      await deps.userRepository.save(
        User.create({
          id: 'bob-id',
          email: 'bob@example.com',
          name: 'Bob',
          avatarKey: null,
          isAdmin: false,
          createdAt: new Date(),
        }),
      );
      await seedLink(deps);

      await deps.useCase.execute(RAW);

      expect((await deps.userRepository.findById('bob-id'))?.name).toBe('Bob');
      expect(await deps.userRepository.count()).toBe(1);
      expect(await deps.families.findMembership('bob-id')).toBeNull();
    });

    it('takes the name of the newest pending invitation', async () => {
      const deps = createUseCase();
      await deps.invitations.replacePending(invite('Old', 'a'));
      await deps.invitations.replacePending(
        FamilyInvitation.issue({
          id: 'b',
          familyId: 'f2',
          email: 'bob@example.com',
          name: 'Newest',
          role: 'adult',
          invitedByUserId: 'o2',
          now: new Date(Date.now() + 1000),
        }),
      );
      await seedLink(deps);

      await deps.useCase.execute(RAW);

      expect(
        (await deps.userRepository.findByEmail('bob@example.com'))?.name,
      ).toBe('Newest');
    });
  });
});
