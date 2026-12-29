import { Client } from '../../domain/client/client';
import { ClientAccess } from '../../domain/client-access/client-access';
import { hashToken } from '../../domain/shared/hash';
import { Family } from '../../domain/family/family';
import {
  InMemoryAuthorizationCodeRepository,
  InMemoryClientAccessRepository,
  InMemoryClientRepository,
  InMemoryFamilyRepository,
} from '../test/in-memory-repositories';
import { EffectiveClientAccess } from '../access/effective-client-access';
import { AuthorizeUseCase } from './authorize.use-case';

const REDIRECT_URI = 'https://budget.example.com/auth/callback';

describe('AuthorizeUseCase', () => {
  function createUseCase() {
    const clientRepository = new InMemoryClientRepository();
    const clientAccessRepository = new InMemoryClientAccessRepository();
    const authorizationCodeRepository =
      new InMemoryAuthorizationCodeRepository();
    const familyRepository = new InMemoryFamilyRepository();
    const useCase = new AuthorizeUseCase(
      clientRepository,
      new EffectiveClientAccess(clientAccessRepository, familyRepository),
      authorizationCodeRepository,
    );
    return {
      familyRepository,
      useCase,
      clientRepository,
      clientAccessRepository,
      authorizationCodeRepository,
    };
  }

  async function seedClient(clientRepository: InMemoryClientRepository) {
    await clientRepository.save(
      Client.create({
        id: 'budget',
        name: 'Foyer Budget',
        clientSecretHash: 'hash',
        redirectUris: [REDIRECT_URI],
        logoutWebhookUrl: null,
        createdAt: new Date(),
      }),
    );
  }

  it('issues an authorization code for an authorized user', async () => {
    const {
      useCase,
      clientRepository,
      clientAccessRepository,
      authorizationCodeRepository,
    } = createUseCase();
    await seedClient(clientRepository);
    await clientAccessRepository.grant(
      ClientAccess.create({ userId: 'user-1', clientId: 'budget' }),
    );

    const code = await useCase.execute({
      userId: 'user-1',
      clientId: 'budget',
      redirectUri: REDIRECT_URI,
    });

    expect(code).toHaveLength(64);
    const stored = await authorizationCodeRepository.findByCodeHash(
      hashToken(code),
    );
    expect(stored?.userId).toBe('user-1');
    expect(stored?.clientId).toBe('budget');
    expect(stored?.redirectUri).toBe(REDIRECT_URI);
  });

  it('stores the PKCE challenge with the code', async () => {
    const {
      useCase,
      clientRepository,
      clientAccessRepository,
      authorizationCodeRepository,
    } = createUseCase();
    await seedClient(clientRepository);
    await clientAccessRepository.grant(
      ClientAccess.create({ userId: 'user-1', clientId: 'budget' }),
    );

    const code = await useCase.execute({
      userId: 'user-1',
      clientId: 'budget',
      redirectUri: REDIRECT_URI,
      codeChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    });

    expect(
      (await authorizationCodeRepository.findByCodeHash(hashToken(code)))
        ?.codeChallenge,
    ).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('rejects an unknown client', async () => {
    const { useCase } = createUseCase();
    await expect(
      useCase.execute({
        userId: 'user-1',
        clientId: 'unknown',
        redirectUri: REDIRECT_URI,
      }),
    ).rejects.toThrow('Unknown client: unknown');
  });

  it('rejects a redirect_uri not registered for the client', async () => {
    const { useCase, clientRepository, clientAccessRepository } =
      createUseCase();
    await seedClient(clientRepository);
    await clientAccessRepository.grant(
      ClientAccess.create({ userId: 'user-1', clientId: 'budget' }),
    );

    await expect(
      useCase.execute({
        userId: 'user-1',
        clientId: 'budget',
        redirectUri: 'https://evil.example.com',
      }),
    ).rejects.toThrow('Invalid redirect_uri');
  });

  it('rejects a user without ClientAccess', async () => {
    const { useCase, clientRepository } = createUseCase();
    await seedClient(clientRepository);

    await expect(
      useCase.execute({
        userId: 'user-1',
        clientId: 'budget',
        redirectUri: REDIRECT_URI,
      }),
    ).rejects.toThrow('User is not authorized for client budget');
  });
  it('issues a code to a member of a family attached to the client, with no explicit grant', async () => {
    const { useCase, clientRepository, familyRepository } = createUseCase();
    await seedClient(clientRepository);
    await familyRepository.createWithOwner(
      Family.create({ id: 'f1', name: 'Dupont' }),
      'user-1',
    );
    await familyRepository.attachClient('f1', 'budget');

    const code = await useCase.execute({
      userId: 'user-1',
      clientId: 'budget',
      redirectUri: REDIRECT_URI,
    });

    expect(code).toHaveLength(64);
  });

  it('refuses a member of a family that is not attached to the client', async () => {
    const { useCase, clientRepository, familyRepository } = createUseCase();
    await seedClient(clientRepository);
    await familyRepository.createWithOwner(
      Family.create({ id: 'f1', name: 'Dupont' }),
      'user-1',
    );

    await expect(
      useCase.execute({
        userId: 'user-1',
        clientId: 'budget',
        redirectUri: REDIRECT_URI,
      }),
    ).rejects.toThrow('not authorized');
  });
});
