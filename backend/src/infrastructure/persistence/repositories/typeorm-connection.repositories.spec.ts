import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Client } from '../../../domain/client/client';
import { Connection } from '../../../domain/connection/connection';
import { Family } from '../../../domain/family/family';
import { User } from '../../../domain/user/user';
import { serializedTypeOrmRoot } from '../../../test-support/serialized-typeorm';
import { ENTITIES } from '../entities';
import { MIGRATIONS } from '../migrations';
import { TypeOrmClientConnectionRepository } from './typeorm-client-connection.repository';
import { TypeOrmClientRepository } from './typeorm-client.repository';
import { TypeOrmConnectionRepository } from './typeorm-connection.repository';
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
      TypeOrmConnectionRepository,
      TypeOrmClientConnectionRepository,
      TypeOrmFamilyRepository,
      TypeOrmUserRepository,
      TypeOrmClientRepository,
    ],
  }).compile();
  const families = moduleRef.get(TypeOrmFamilyRepository);
  await moduleRef.get(TypeOrmUserRepository).save(
    User.create({
      id: 'owner',
      email: 'o@example.com',
      name: 'O',
      avatarKey: null,
      isAdmin: false,
      createdAt: new Date(),
    }),
  );
  await moduleRef.get(TypeOrmClientRepository).save(
    Client.create({
      id: 'app',
      name: 'App',
      clientSecretHash: 'h',
      redirectUris: ['https://app.example.com/cb'],
      logoutWebhookUrl: null,
      createdAt: new Date(),
    }),
  );
  await families.createWithOwner(
    Family.create({ id: 'f1', name: 'D' }),
    'owner',
  );
  return {
    moduleRef,
    families,
    clients: moduleRef.get(TypeOrmClientRepository),
    connections: moduleRef.get(TypeOrmConnectionRepository),
    permissions: moduleRef.get(TypeOrmClientConnectionRepository),
  };
}

const connection = (id: string) =>
  Connection.create({
    id,
    familyId: 'f1',
    provider: 'google',
    status: 'connected',
    encryptedSecret: `v1.${id}`,
    createdAt: new Date(),
  });

describe('TypeOrmConnectionRepository', () => {
  it('replace creates, then swaps in a new id leaving one row', async () => {
    const { connections, moduleRef } = await setup();

    await connections.replace(connection('c1'));
    await connections.replace(connection('c2'));

    expect(await connections.findById('c1')).toBeNull();
    expect((await connections.findByFamily('f1', 'google'))?.id).toBe('c2');
    expect(await connections.findAllByFamily('f1')).toHaveLength(1);
    await moduleRef.close();
  });

  it('markExpired only touches a connected row with that very id', async () => {
    const { connections, moduleRef } = await setup();
    await connections.replace(connection('c1'));

    expect(await connections.markExpired('other')).toBe(false);
    expect(await connections.markExpired('c1')).toBe(true);
    expect(await connections.markExpired('c1')).toBe(false);
    expect((await connections.findById('c1'))?.status).toBe('expired');

    await connections.replace(connection('c2'));
    expect(await connections.markExpired('c1')).toBe(false);
    expect((await connections.findById('c2'))?.status).toBe('connected');
    await moduleRef.close();
  });

  it('keeps the sealed secret as stored and deletes by id', async () => {
    const { connections, moduleRef } = await setup();
    await connections.replace(connection('c1'));

    expect((await connections.findById('c1'))?.encryptedSecret).toBe('v1.c1');
    await connections.delete('c1');
    expect(await connections.findById('c1')).toBeNull();
    await moduleRef.close();
  });

  it('dissolving the family deletes its connections', async () => {
    const { connections, families, moduleRef } = await setup();
    await connections.replace(connection('c1'));

    await families.delete('f1');

    expect(await connections.findById('c1')).toBeNull();
    await moduleRef.close();
  });
});

describe('TypeOrmClientConnectionRepository', () => {
  it('is empty by default, allows and revokes idempotently', async () => {
    const { permissions, moduleRef } = await setup();
    expect(await permissions.has('app', 'google-calendar.events')).toBe(false);
    expect(await permissions.list('app')).toEqual([]);

    await permissions.allow('app', 'google-calendar.events');
    await permissions.allow('app', 'google-calendar.events');
    expect(await permissions.has('app', 'google-calendar.events')).toBe(true);
    expect(await permissions.list('app')).toEqual(['google-calendar.events']);

    await permissions.revoke('app', 'google-calendar.events');
    await permissions.revoke('app', 'google-calendar.events');
    expect(await permissions.has('app', 'google-calendar.events')).toBe(false);
    await moduleRef.close();
  });

  it('deleting the client removes its permissions', async () => {
    const { permissions, clients, moduleRef } = await setup();
    await permissions.allow('app', 'google-calendar.events');

    await clients.delete('app');

    expect(await permissions.list('app')).toEqual([]);
    await moduleRef.close();
  });
});
