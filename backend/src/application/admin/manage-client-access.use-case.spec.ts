import { RefreshToken } from '../../domain/auth/refresh-token';
import { Client } from '../../domain/client/client';
import { ClientAccess } from '../../domain/client-access/client-access';
import { User } from '../../domain/user/user';
import {
  InMemoryClientAccessRepository,
  FakeWebhookNotifier,
  InMemoryClientRepository,
  InMemoryFamilyRepository,
  InMemoryRefreshTokenRepository,
  InMemoryUserRepository,
} from '../test/in-memory-repositories';
import { Family } from '../../domain/family/family';
import {
  GrantClientAccessUseCase,
  ListClientAccessUseCase,
  RevokeClientAccessUseCase,
} from './manage-client-access.use-case';

describe('manage client access use-cases', () => {
  function createDeps() {
    const clientRepository = new InMemoryClientRepository();
    const userRepository = new InMemoryUserRepository();
    const clientAccessRepository = new InMemoryClientAccessRepository();
    const refreshTokenRepository = new InMemoryRefreshTokenRepository();
    const webhookNotifier = new FakeWebhookNotifier();
    const familyRepository = new InMemoryFamilyRepository();
    return {
      familyRepository,
      clientRepository,
      userRepository,
      clientAccessRepository,
      refreshTokenRepository,
      webhookNotifier,
    };
  }

  function newRevoke(deps: ReturnType<typeof createDeps>) {
    return new RevokeClientAccessUseCase(
      deps.clientRepository,
      deps.clientAccessRepository,
      deps.refreshTokenRepository,
      deps.webhookNotifier,
      deps.familyRepository,
    );
  }

  async function seed(deps: ReturnType<typeof createDeps>) {
    await deps.clientRepository.save(
      Client.create({
        id: 'budget',
        name: 'Foyer Budget',
        clientSecretHash: 'hash',
        redirectUris: ['https://budget.example.com/auth/callback'],
        logoutWebhookUrl: null,
        createdAt: new Date(),
      }),
    );
    await deps.userRepository.save(
      User.create({
        id: 'user-1',
        email: 'alice@example.com',
        name: 'Alice',
        avatarKey: null,
        isAdmin: false,
        createdAt: new Date(),
      }),
    );
  }

  it('grants, lists, and revokes client access', async () => {
    const deps = createDeps();
    await seed(deps);
    const grant = new GrantClientAccessUseCase(
      deps.clientRepository,
      deps.userRepository,
      deps.clientAccessRepository,
    );
    const list = new ListClientAccessUseCase(
      deps.clientRepository,
      deps.clientAccessRepository,
    );
    const revoke = newRevoke(deps);

    await grant.execute('budget', 'user-1');
    expect(await list.execute('budget')).toEqual(['user-1']);

    await revoke.execute('budget', 'user-1');
    expect(await list.execute('budget')).toEqual([]);
  });

  it('rejects granting access for an unknown client', async () => {
    const deps = createDeps();
    await seed(deps);
    const grant = new GrantClientAccessUseCase(
      deps.clientRepository,
      deps.userRepository,
      deps.clientAccessRepository,
    );

    await expect(grant.execute('unknown', 'user-1')).rejects.toThrow(
      'Client unknown not found',
    );
  });

  it('rejects granting access for an unknown user', async () => {
    const deps = createDeps();
    await seed(deps);
    const grant = new GrantClientAccessUseCase(
      deps.clientRepository,
      deps.userRepository,
      deps.clientAccessRepository,
    );

    await expect(grant.execute('budget', 'unknown')).rejects.toThrow(
      'User unknown not found',
    );
  });

  it('rejects listing access for an unknown client', async () => {
    const deps = createDeps();
    const list = new ListClientAccessUseCase(
      deps.clientRepository,
      deps.clientAccessRepository,
    );

    await expect(list.execute('unknown')).rejects.toThrow(
      'Client unknown not found',
    );
  });

  describe('revoking access', () => {
    async function seedClients(deps: ReturnType<typeof createDeps>) {
      await seed(deps);
      for (const [id, webhook] of [
        ['budget', 'https://budget.example.com/hook'],
        ['memory', 'https://memory.example.com/hook'],
        ['silent', null],
      ] as const) {
        await deps.clientRepository.save(
          Client.create({
            id,
            name: id,
            clientSecretHash: 'hash',
            redirectUris: [`https://${id}.example.com/cb`],
            logoutWebhookUrl: webhook,
            webhookSecret: 'whsec',
            createdAt: new Date(),
          }),
        );
        await deps.clientAccessRepository.grant(
          ClientAccess.create({ userId: 'user-1', clientId: id }),
        );
        await deps.refreshTokenRepository.save(
          RefreshToken.issue({
            id: `rt-${id}`,
            tokenHash: `hash-${id}`,
            userId: 'user-1',
            clientId: id,
            createdAt: new Date(),
            familyId: `fam-${id}`,
          }),
        );
      }
    }

    it('notifies only the concerned client, signed, with the exact payload', async () => {
      const deps = createDeps();
      await seedClients(deps);

      await newRevoke(deps).execute('memory', 'user-1');

      expect(deps.webhookNotifier.calls).toEqual([
        {
          url: 'https://memory.example.com/hook',
          payload: { userId: 'user-1', event: 'access_revoked' },
          secrets: ['whsec'],
        },
      ]);
    });

    it('deletes the refresh tokens of that client only', async () => {
      const deps = createDeps();
      await seedClients(deps);

      await newRevoke(deps).execute('memory', 'user-1');

      const left = await deps.refreshTokenRepository.findAllForUser('user-1');
      expect(left.map((t) => t.clientId).sort()).toEqual(['budget', 'silent']);
      expect(await deps.clientAccessRepository.exists('user-1', 'memory')).toBe(
        false,
      );
      expect(await deps.clientAccessRepository.exists('user-1', 'budget')).toBe(
        true,
      );
    });

    it('sends nothing for a client without webhook url', async () => {
      const deps = createDeps();
      await seedClients(deps);

      await newRevoke(deps).execute('silent', 'user-1');

      expect(deps.webhookNotifier.calls).toEqual([]);
    });

    it('is replayable: notifies again even if the grant is already gone', async () => {
      const deps = createDeps();
      await seedClients(deps);
      const revoke = newRevoke(deps);

      await revoke.execute('memory', 'user-1');
      await revoke.execute('memory', 'user-1');

      expect(deps.webhookNotifier.calls).toHaveLength(2);
    });

    it('does not fail nor wait when the webhook delivery fails', async () => {
      const deps = createDeps();
      await seedClients(deps);
      vi.spyOn(deps.webhookNotifier, 'notify').mockRejectedValue(
        new Error('down'),
      );

      await expect(
        newRevoke(deps).execute('memory', 'user-1'),
      ).resolves.toBeUndefined();
      expect(await deps.clientAccessRepository.exists('user-1', 'memory')).toBe(
        false,
      );
    });

    it('rejects an unknown client', async () => {
      const deps = createDeps();
      await expect(newRevoke(deps).execute('nope', 'user-1')).rejects.toThrow(
        'Client nope not found',
      );
    });
    describe('access that comes from a family', () => {
      async function seedFamily(deps: ReturnType<typeof createDeps>) {
        await seedClients(deps);
        await deps.familyRepository.createWithOwner(
          Family.create({ id: 'f1', name: 'Dupont' }),
          'user-1',
        );
        await deps.familyRepository.attachClient('f1', 'memory');
      }

      it('answers 409 ACCESS_FROM_FAMILY and changes nothing', async () => {
        const deps = createDeps();
        await seedFamily(deps);

        await expect(
          newRevoke(deps).execute('memory', 'user-1'),
        ).rejects.toMatchObject({
          status: 409,
          response: { code: 'ACCESS_FROM_FAMILY' },
        });

        expect(deps.webhookNotifier.calls).toEqual([]);
        expect(
          await deps.refreshTokenRepository.findAllForUser('user-1'),
        ).toHaveLength(3);
        expect(
          await deps.clientAccessRepository.exists('user-1', 'memory'),
        ).toBe(true);
      });

      it('still answers 409 when the explicit grant exists too', async () => {
        const deps = createDeps();
        await seedFamily(deps);

        await expect(
          newRevoke(deps).execute('memory', 'user-1'),
        ).rejects.toMatchObject({ status: 409 });
      });

      it('keeps the usual behaviour for a client the family is not attached to', async () => {
        const deps = createDeps();
        await seedFamily(deps);

        await newRevoke(deps).execute('budget', 'user-1');

        expect(deps.webhookNotifier.calls).toHaveLength(1);
      });
    });
  });
});
