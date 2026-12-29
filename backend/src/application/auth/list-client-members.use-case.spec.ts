import { UnauthorizedException } from '@nestjs/common';
import { Client } from '../../domain/client/client';
import { ClientAccess } from '../../domain/client-access/client-access';
import { hashSecret } from '../../domain/shared/hash';
import { Family } from '../../domain/family/family';
import {
  InMemoryClientAccessRepository,
  InMemoryClientRepository,
  InMemoryFamilyRepository,
} from '../test/in-memory-repositories';
import { EffectiveClientAccess } from '../access/effective-client-access';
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
    const families = new InMemoryFamilyRepository();
    return {
      families,
      useCase: new ListClientMembersUseCase(
        clients,
        new EffectiveClientAccess(access, families),
      ),
    };
  }

  it('returns only the members of the calling client', async () => {
    const { useCase } = await setup();
    const members = await useCase.execute({
      clientId: 'memory',
      clientSecret: 'secret-memory',
    });
    expect(members).toEqual({ userIds: ['u1', 'u2'] });
    expect(members).not.toHaveProperty('families');
  });

  it('rejects a wrong secret', async () => {
    const { useCase } = await setup();
    await expect(
      useCase.execute({ clientId: 'memory', clientSecret: 'secret-budget' }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects an unknown client', async () => {
    const { useCase } = await setup();
    await expect(
      useCase.execute({ clientId: 'ghost', clientSecret: 'x' }),
    ).rejects.toThrow(UnauthorizedException);
  });
  it('adds the members of attached families, once, with their roles', async () => {
    const { useCase, families } = await setup();
    await families.createWithOwner(
      Family.create({ id: 'f1', name: 'Dupont' }),
      'u1',
    );
    await families.createWithOwner(
      Family.create({ id: 'f2', name: 'Martin' }),
      'u9',
    );
    await families.attachClient('f1', 'memory');

    const members = await useCase.execute({
      clientId: 'memory',
      clientSecret: 'secret-memory',
    });

    expect(members).toEqual({
      userIds: ['u1', 'u2'],
      families: [{ id: 'f1', members: [{ userId: 'u1', role: 'owner' }] }],
    });
  });

  it('does not show the families of another client', async () => {
    const { useCase, families } = await setup();
    await families.createWithOwner(
      Family.create({ id: 'f1', name: 'Dupont' }),
      'u7',
    );
    await families.attachClient('f1', 'budget');

    const members = await useCase.execute({
      clientId: 'memory',
      clientSecret: 'secret-memory',
    });

    expect(members).toEqual({ userIds: ['u1', 'u2'] });
  });
});
