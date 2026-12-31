import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Client } from '../../../domain/client/client';
import { Family } from '../../../domain/family/family';
import { User } from '../../../domain/user/user';
import { serializedTypeOrmRoot } from '../../../test-support/serialized-typeorm';
import { ENTITIES } from '../entities';
import { MIGRATIONS } from '../migrations';
import { TypeOrmClientRepository } from './typeorm-client.repository';
import { TypeOrmFamilyRepository } from './typeorm-family.repository';
import { TypeOrmUserRepository } from './typeorm-user.repository';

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
      TypeOrmFamilyRepository,
      TypeOrmUserRepository,
      TypeOrmClientRepository,
    ],
  }).compile();
  const families = moduleRef.get(TypeOrmFamilyRepository);
  const users = moduleRef.get(TypeOrmUserRepository);
  const clients = moduleRef.get(TypeOrmClientRepository);
  for (const id of ['owner', 'adult', 'newbie', 'other']) {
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
  for (const id of ['app', 'second']) {
    await clients.save(
      Client.create({
        id,
        name: id,
        clientSecretHash: 'h',
        redirectUris: [`https://${id}.example.com/cb`],
        logoutWebhookUrl: null,
        createdAt: new Date(),
      }),
    );
  }
  await families.createWithOwner(
    Family.create({ id: 'f1', name: 'Dupont' }),
    'owner',
  );
  return { moduleRef, families, users, clients };
}

describe('TypeOrmFamilyRepository', () => {
  it('creates a family with its owner, and refuses an owner who already has a family, leaving nothing behind', async () => {
    const { families, moduleRef } = await setup();

    expect(
      await families.createWithOwner(
        Family.create({ id: 'f2', name: 'Autres' }),
        'owner',
      ),
    ).toBe(false);

    expect(await families.findById('f2')).toBeNull();
    expect((await families.findMembership('owner'))?.familyId).toBe('f1');
    await moduleRef.close();
  });

  it('finds members, changes roles and removes members, never touching the owner', async () => {
    const { families, moduleRef } = await setup();
    await families.addMember('f1', 'newbie', 'adult');

    expect(await families.setRole('f1', 'newbie', 'child')).toBe(true);
    expect((await families.findMembership('newbie'))?.role).toBe('child');
    expect(await families.setRole('f1', 'owner', 'child')).toBe(false);
    expect(await families.removeMember('f1', 'owner')).toBe(false);
    expect(await families.removeMember('f1', 'newbie')).toBe(true);
    expect(await families.removeMember('f1', 'newbie')).toBe(false);
    expect((await families.findMembers('f1')).map((m) => m.userId)).toEqual([
      'owner',
    ]);
    await moduleRef.close();
  });

  it('a screen is stored, listed last-role intact, and setRole never touches it (the condition is in the UPDATE)', async () => {
    const { families, moduleRef } = await setup();
    expect(await families.addMember('f1', 'newbie', 'screen')).toBe('added');

    expect(await families.setRole('f1', 'newbie', 'adult')).toBe(false);
    expect(await families.setRole('f1', 'owner', 'adult')).toBe(false);

    expect((await families.findMembership('newbie'))?.role).toBe('screen');
    expect(await families.removeMember('f1', 'newbie')).toBe(true);
    await moduleRef.close();
  });

  it('adds a member once: taken for a second add, in this or another family; missing for an unknown family or user', async () => {
    const { families, moduleRef } = await setup();
    await families.createWithOwner(
      Family.create({ id: 'f2', name: 'Autres' }),
      'other',
    );

    expect(await families.addMember('f1', 'newbie', 'child')).toBe('added');
    expect(await families.addMember('f1', 'newbie', 'adult')).toBe('taken');
    expect(await families.addMember('f2', 'newbie', 'adult')).toBe('taken');
    expect(await families.addMember('f1', 'other', 'adult')).toBe('taken');
    expect(await families.addMember('nope', 'adult', 'adult')).toBe('missing');
    expect(await families.addMember('f1', 'ghost', 'adult')).toBe('missing');
    expect((await families.findMembership('newbie'))?.role).toBe('child');
    await moduleRef.close();
  });

  it('two simultaneous adds of the same user give one membership', async () => {
    const { families, moduleRef } = await setup();
    await families.createWithOwner(
      Family.create({ id: 'f2', name: 'Autres' }),
      'other',
    );

    const outcomes = await Promise.all([
      families.addMember('f1', 'newbie', 'adult'),
      families.addMember('f2', 'newbie', 'child'),
    ]);

    expect([...outcomes].sort()).toEqual(['added', 'taken']);
    expect(
      (await families.findAllMembers()).filter((m) => m.userId === 'newbie'),
    ).toHaveLength(1);
    await moduleRef.close();
  });

  it('attaches idempotently and answers the attached membership of a user for a client', async () => {
    const { families, moduleRef } = await setup();

    await families.attachClient('f1', 'app');
    await families.attachClient('f1', 'app');

    expect(await families.findClientIds('f1')).toEqual(['app']);
    expect(await families.findAttachedFamilyIds('app')).toEqual(['f1']);
    expect((await families.findAttachedMembership('owner', 'app'))?.role).toBe(
      'owner',
    );
    expect(await families.findAttachedMembership('owner', 'second')).toBeNull();
    expect(await families.findAttachedMembership('other', 'app')).toBeNull();
    expect(
      (await families.findMembersAttachedToClient('app')).map((m) => m.userId),
    ).toEqual(['owner']);
    await families.detachClient('f1', 'app');
    expect(await families.findAttachedMembership('owner', 'app')).toBeNull();
    await moduleRef.close();
  });

  it('dissolving a family takes its members and attachments with it', async () => {
    const { families, moduleRef } = await setup();
    await families.attachClient('f1', 'app');

    await families.delete('f1');

    expect(await families.findAllMembers()).toEqual([]);
    expect(await families.findAllAttachments()).toEqual([]);
    await moduleRef.close();
  });

  it('deleting a client removes its attachments', async () => {
    const { families, clients, moduleRef } = await setup();
    await families.attachClient('f1', 'app');

    await clients.delete('app');

    expect(await families.findClientIds('f1')).toEqual([]);
    await moduleRef.close();
  });
});
