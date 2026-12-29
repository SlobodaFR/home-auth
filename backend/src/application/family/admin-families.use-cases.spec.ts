import { ConflictException, NotFoundException } from '@nestjs/common';
import { ClientAccess } from '../../domain/client-access/client-access';
import { Family } from '../../domain/family/family';
import { FamilyInvitation } from '../../domain/family/family-invitation';
import { connectionHarness } from '../test/connection-harness';
import {
  AttachClientUseCase,
  CreateFamilyUseCase,
  DetachClientUseCase,
  DissolveFamilyUseCase,
  ListClientFamilyAccessUseCase,
  ListFamiliesUseCase,
} from './admin-families.use-cases';

async function setup() {
  const h = await connectionHarness();
  return {
    h,
    list: new ListFamiliesUseCase(h.families),
    create: new CreateFamilyUseCase(h.families, h.users),
    dissolve: new DissolveFamilyUseCase(h.families, h.revocation, h.disposal),
    attach: new AttachClientUseCase(h.families, h.clients),
    detach: new DetachClientUseCase(h.families, h.clients, h.revocation),
    listAccess: new ListClientFamilyAccessUseCase(h.families, h.clients),
  };
}

describe('ListFamiliesUseCase', () => {
  it('summarizes each family', async () => {
    const { list } = await setup();
    expect(await list.execute()).toEqual([
      {
        id: 'f1',
        name: 'Les Dupont',
        ownerUserId: 'owner',
        memberCount: 3,
        clientIds: ['app'],
      },
    ]);
  });
});

describe('CreateFamilyUseCase', () => {
  it('creates the family with the given user as owner', async () => {
    const { create, h } = await setup();

    const created = await create.execute({
      name: ' Les Martin ',
      ownerUserId: 'outsider',
    });

    expect(created).toMatchObject({
      name: 'Les Martin',
      ownerUserId: 'outsider',
      memberCount: 1,
      clientIds: [],
    });
    expect((await h.families.findMembership('outsider'))?.role).toBe('owner');
  });

  it('answers 404 for an unknown user and 409 when the user already has a family', async () => {
    const { create } = await setup();
    await expect(
      create.execute({ name: 'X', ownerUserId: 'ghost' }),
    ).rejects.toThrow(NotFoundException);
    await expect(
      create.execute({ name: 'X', ownerUserId: 'child' }),
    ).rejects.toThrow(ConflictException);
  });

  it('answers 400 for an invalid name', async () => {
    const { create } = await setup();
    await expect(
      create.execute({ name: ' ', ownerUserId: 'outsider' }),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe('attach and detach', () => {
  it('attaching gives access at once, sends no webhook and is idempotent', async () => {
    const { attach, h } = await setup();

    await attach.execute('f1', 'other');
    await attach.execute('f1', 'other');

    expect(await h.clientAccess.hasAccess('child', 'other')).toBe(true);
    expect(h.notifier.calls).toEqual([]);
    expect(await h.families.findClientIds('f1')).toEqual(['app', 'other']);
  });

  it('answers 404 for an unknown family or client', async () => {
    const { attach } = await setup();
    await expect(attach.execute('ghost', 'app')).rejects.toThrow(
      NotFoundException,
    );
    await expect(attach.execute('f1', 'ghost')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('detaching cuts every member without explicit grant: attachment first, tokens, then webhooks', async () => {
    const { detach, h } = await setup();
    await h.explicitAccess.grant(
      ClientAccess.create({ userId: 'adult', clientId: 'app' }),
    );
    for (const user of ['owner', 'adult', 'child']) {
      await h.issueRefresh(user, 'app');
    }
    const attachedWhenNotified: boolean[] = [];
    vi.spyOn(h.notifier, 'notify').mockImplementation(async () => {
      attachedWhenNotified.push(
        (await h.families.findClientIds('f1')).includes('app'),
      );
    });

    await detach.execute('f1', 'app');

    expect(attachedWhenNotified).toEqual([false, false]);
    expect(
      (await h.refreshTokens.findAllForUser('adult')).map((t) => t.clientId),
    ).toEqual(['app']);
    expect(await h.refreshTokens.findAllForUser('owner')).toEqual([]);
    expect(await h.refreshTokens.findAllForUser('child')).toEqual([]);
  });

  it('is idempotent: detaching what is not attached cuts and sends nothing', async () => {
    const { detach, h } = await setup();

    await detach.execute('f1', 'other');

    expect(h.notifier.calls).toEqual([]);
  });

  it('answers 404 for an unknown family on detach', async () => {
    const { detach } = await setup();
    await expect(detach.execute('ghost', 'app')).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('DissolveFamilyUseCase', () => {
  it('removes the family, its invitations and attachments, then cuts every member', async () => {
    const { dissolve, h } = await setup();
    await h.invitations.replacePending(
      FamilyInvitation.issue({
        id: 'inv',
        familyId: 'f1',
        email: 'n@example.com',
        name: 'N',
        role: 'child',
        invitedByUserId: 'owner',
      }),
    );
    for (const user of ['owner', 'adult', 'child']) {
      await h.issueRefresh(user, 'app');
    }

    await dissolve.execute('f1');

    expect(await h.families.findById('f1')).toBeNull();
    expect(await h.families.findAllMembers()).toEqual([]);
    expect(await h.families.findAllAttachments()).toEqual([]);
    expect(h.notifier.calls.map((c) => c.payload)).toEqual([
      { userId: 'owner', event: 'access_revoked' },
      { userId: 'adult', event: 'access_revoked' },
      { userId: 'child', event: 'access_revoked' },
    ]);
    for (const user of ['owner', 'adult', 'child']) {
      expect(await h.refreshTokens.findAllForUser(user)).toEqual([]);
    }
  });

  it('keeps a member who has an explicit grant', async () => {
    const { dissolve, h } = await setup();
    await h.explicitAccess.grant(
      ClientAccess.create({ userId: 'child', clientId: 'app' }),
    );

    await dissolve.execute('f1');

    expect(h.notifier.calls.map((c) => c.payload)).toEqual([
      { userId: 'owner', event: 'access_revoked' },
      { userId: 'adult', event: 'access_revoked' },
    ]);
  });

  it('answers 404 for an unknown family', async () => {
    const { dissolve } = await setup();
    await expect(dissolve.execute('ghost')).rejects.toThrow(NotFoundException);
  });

  it('keeps other families untouched', async () => {
    const { dissolve, h } = await setup();
    await h.families.createWithOwner(
      Family.create({ id: 'f2', name: 'Autres' }),
      'outsider',
    );

    await dissolve.execute('f1');

    expect((await h.families.findMembership('outsider'))?.familyId).toBe('f2');
  });
});

describe('ListClientFamilyAccessUseCase', () => {
  it('lists the access that comes from families', async () => {
    const { listAccess } = await setup();
    expect(await listAccess.execute('app')).toEqual([
      { userId: 'owner', familyId: 'f1', role: 'owner' },
      { userId: 'adult', familyId: 'f1', role: 'adult' },
      { userId: 'child', familyId: 'f1', role: 'child' },
    ]);
    expect(await listAccess.execute('other')).toEqual([]);
  });

  it('answers 404 for an unknown client', async () => {
    const { listAccess } = await setup();
    await expect(listAccess.execute('ghost')).rejects.toThrow(
      NotFoundException,
    );
  });
});
