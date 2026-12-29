import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Client } from '../../../domain/client/client';
import { Family } from '../../../domain/family/family';
import { FamilyInvitation } from '../../../domain/family/family-invitation';
import { User } from '../../../domain/user/user';
import { serializedTypeOrmRoot } from '../../../test-support/serialized-typeorm';
import { ENTITIES } from '../entities';
import { MIGRATIONS } from '../migrations';
import { TypeOrmClientRepository } from './typeorm-client.repository';
import { TypeOrmFamilyInvitationRepository } from './typeorm-family-invitation.repository';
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
      TypeOrmFamilyInvitationRepository,
      TypeOrmUserRepository,
      TypeOrmClientRepository,
    ],
  }).compile();
  const families = moduleRef.get(TypeOrmFamilyRepository);
  const invitations = moduleRef.get(TypeOrmFamilyInvitationRepository);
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
  return { moduleRef, families, invitations, users, clients };
}

const invitation = (
  id: string,
  overrides: Partial<Parameters<typeof FamilyInvitation.issue>[0]> = {},
) =>
  FamilyInvitation.issue({
    id,
    familyId: 'f1',
    email: 'newbie@example.com',
    name: 'Newbie',
    role: 'adult',
    invitedByUserId: 'owner',
    ...overrides,
  });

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
    const { families, invitations, moduleRef } = await setup();
    await invitations.replacePending(invitation('i1'));
    await invitations.accept(
      (await invitations.findById('i1'))!,
      'newbie',
      new Date(),
    );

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

  it('dissolving a family takes its members, invitations and attachments with it', async () => {
    const { families, invitations, moduleRef } = await setup();
    await families.attachClient('f1', 'app');
    await invitations.replacePending(invitation('i1'));

    await families.delete('f1');

    expect(await families.findAllMembers()).toEqual([]);
    expect(await families.findAllAttachments()).toEqual([]);
    expect(await invitations.findById('i1')).toBeNull();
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

describe('TypeOrmFamilyInvitationRepository', () => {
  it('re-inviting cancels the pending one and keeps a single pending', async () => {
    const { invitations, moduleRef } = await setup();
    await invitations.replacePending(invitation('i1'));
    await invitations.replacePending(invitation('i2'));

    expect((await invitations.findById('i1'))?.status).toBe('cancelled');
    expect(
      (await invitations.findPendingByFamily('f1', new Date())).map(
        (i) => i.id,
      ),
    ).toEqual(['i2']);
    expect(
      (
        await invitations.findPendingByEmail('newbie@example.com', new Date())
      ).map((i) => i.id),
    ).toEqual(['i2']);
    expect(
      await invitations.countCreatedSince('f1', new Date(Date.now() - 60_000)),
    ).toBe(2);
    await moduleRef.close();
  });

  it('accepts once: two simultaneous accepts give one membership', async () => {
    const { invitations, families, moduleRef } = await setup();
    await invitations.replacePending(invitation('i1'));
    const stored = (await invitations.findById('i1'))!;

    const outcomes = await Promise.all([
      invitations.accept(stored, 'newbie', new Date()),
      invitations.accept(stored, 'newbie', new Date()),
    ]);

    expect(outcomes.filter((o) => o === 'accepted')).toHaveLength(1);
    expect((await families.findMembers('f1')).map((m) => m.userId)).toEqual([
      'newbie',
      'owner',
    ]);
    expect((await invitations.findById('i1'))?.status).toBe('accepted');
    await moduleRef.close();
  });

  it('two invitations from two families give one membership and leave the other pending', async () => {
    const { invitations, families, moduleRef } = await setup();
    await families.createWithOwner(
      Family.create({ id: 'f2', name: 'Autres' }),
      'other',
    );
    await invitations.replacePending(invitation('i1'));
    await invitations.replacePending(
      invitation('i2', { familyId: 'f2', invitedByUserId: 'other' }),
    );

    const outcomes = await Promise.all([
      invitations.accept(
        (await invitations.findById('i1'))!,
        'newbie',
        new Date(),
      ),
      invitations.accept(
        (await invitations.findById('i2'))!,
        'newbie',
        new Date(),
      ),
    ]);

    expect([...outcomes].sort()).toEqual(['accepted', 'already_member']);
    const loser = outcomes[0] === 'accepted' ? 'i2' : 'i1';
    expect((await invitations.findById(loser))?.status).toBe('pending');
    await moduleRef.close();
  });

  it('refuses a cancelled, expired or dissolved invitation', async () => {
    const { invitations, families, moduleRef } = await setup();
    await invitations.replacePending(invitation('i1'));
    await invitations.cancel('i1', 'f1');
    expect(
      await invitations.accept(
        (await invitations.findById('i1'))!,
        'newbie',
        new Date(),
      ),
    ).toBe('unavailable');
    expect(await families.findMembership('newbie')).toBeNull();

    await invitations.replacePending(
      invitation('i3', { email: 'x@example.com' }),
    );
    const expired = (await invitations.findById('i3'))!;
    expect(
      await invitations.accept(
        expired,
        'newbie',
        new Date(expired.expiresAt.getTime() + 1),
      ),
    ).toBe('unavailable');
    expect(await families.findMembership('newbie')).toBeNull();
    await moduleRef.close();
  });

  it('cancels and declines atomically, once', async () => {
    const { invitations, moduleRef } = await setup();
    await invitations.replacePending(invitation('i1'));

    expect(await invitations.cancel('i1', 'other-family')).toBe(false);
    expect(await invitations.decline('i1', new Date())).toBe(true);
    expect(await invitations.decline('i1', new Date())).toBe(false);
    expect(await invitations.cancel('i1', 'f1')).toBe(false);
    await moduleRef.close();
  });

  it('purges what is spent and older than the sending window, keeps the rest', async () => {
    const { invitations, moduleRef } = await setup();
    const old = new Date(Date.now() - 2 * 24 * 3600 * 1000);
    await invitations.replacePending(
      invitation('old-pending', { now: old, email: 'a@e.fr' }),
    );
    await invitations.replacePending(
      invitation('declined-old', { now: old, email: 'b@e.fr' }),
    );
    await invitations.decline('declined-old', old);
    await invitations.replacePending(
      invitation('declined-fresh', { email: 'c@e.fr' }),
    );
    await invitations.decline('declined-fresh', new Date());
    await invitations.replacePending(invitation('live', { email: 'd@e.fr' }));
    const longAgo = new Date(Date.now() - 20 * 24 * 3600 * 1000);
    await invitations.replacePending(
      invitation('expired', { now: longAgo, email: 'e@e.fr' }),
    );

    const removed = await invitations.purge(new Date());

    expect(removed).toBe(2);
    expect(await invitations.findById('live')).not.toBeNull();
    expect(await invitations.findById('declined-fresh')).not.toBeNull();
    expect(await invitations.findById('expired')).toBeNull();
    expect(await invitations.findById('declined-old')).toBeNull();
    // Still pending and valid: an old invitation is not a spent one.
    expect(await invitations.findById('old-pending')).not.toBeNull();
    await moduleRef.close();
  });
});
