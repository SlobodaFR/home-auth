import { UnauthorizedException } from '@nestjs/common';
import { Client } from '../../domain/client/client';
import { ClientAccess } from '../../domain/client-access/client-access';
import { hashSecret } from '../../domain/shared/hash';
import {
  InMemoryClientAccessRepository,
  InMemoryClientRepository,
} from '../test/in-memory-repositories';
import { ListClientMembersUseCase } from './list-client-members.use-case';

describe('ListClientMembersUseCase', () => {
  async function setup() {
    const clients = new InMemoryClientRepository();
    const access = new InMemoryClientAccessRepository();
    for (const id of ['memory', 'budget']) {
      await clients.save(
        Client.create({
          id,
          name: id,
          clientSecretHash: await hashSecret(`secret-${id}`),
          redirectUris: [`https://${id}.example.com/cb`],
          logoutWebhookUrl: null,
          createdAt: new Date(),
        }),
      );
    }
    await access.grant(
      ClientAccess.create({ userId: 'u1', clientId: 'memory' }),
    );
    await access.grant(
      ClientAccess.create({ userId: 'u2', clientId: 'memory' }),
    );
    await access.grant(
      ClientAccess.create({ userId: 'u3', clientId: 'budget' }),
    );
    return new ListClientMembersUseCase(clients, access);
  }

  it('returns only the members of the calling client', async () => {
    const useCase = await setup();
    const ids = await useCase.execute({
      clientId: 'memory',
      clientSecret: 'secret-memory',
    });
    expect(ids.sort()).toEqual(['u1', 'u2']);
  });

  it('rejects a wrong secret', async () => {
    const useCase = await setup();
    await expect(
      useCase.execute({ clientId: 'memory', clientSecret: 'secret-budget' }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects an unknown client', async () => {
    const useCase = await setup();
    await expect(
      useCase.execute({ clientId: 'ghost', clientSecret: 'x' }),
    ).rejects.toThrow(UnauthorizedException);
  });
});
