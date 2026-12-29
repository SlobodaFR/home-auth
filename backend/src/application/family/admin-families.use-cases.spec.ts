import { ConflictException, NotFoundException } from '@nestjs/common';
import { ClientAccess } from '../../domain/client-access/client-access';
import { Family } from '../../domain/family/family';
import { connectionHarness } from '../test/connection-harness';
import {
  AddOrChangeFamilyMemberUseCase,
  AdminRemoveFamilyMemberUseCase,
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
    setMember: new AddOrChangeFamilyMemberUseCase(h.families, h.users),
    removeMember: new AdminRemoveFamilyMemberUseCase(
      h.families,
      h.revocation,
      h.disposal,
    ),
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
        members: [
          { userId: 'owner', role: 'owner' },
          { userId: 'adult', role: 'adult' },
          { userId: 'child', role: 'child' },
        ],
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
      members: [{ userId: 'outsider', role: 'owner' }],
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
  it('removes the family and its attachments, then cuts every member', async () => {
    const { dissolve, h } = await setup();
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

describe('AddOrChangeFamilyMemberUseCase', () => {
  it('adds a free account with the given role, sends no webhook and gives access at once', async () => {
    const { setMember, h } = await setup();

    await setMember.execute('f1', 'outsider', 'child');

    expect(await h.families.findMembership('outsider')).toMatchObject({
      familyId: 'f1',
      role: 'child',
    });
    expect(h.notifier.calls).toEqual([]);
    expect(await h.clientAccess.hasAccess('outsider', 'app')).toBe(true);
  });

  it('is idempotent and changes the role of a member of this very family', async () => {
    const { setMember, h } = await setup();

    await setMember.execute('f1', 'adult', 'child');
    await setMember.execute('f1', 'adult', 'child');

    expect((await h.families.findMembership('adult'))?.role).toBe('child');
  });

  it('answers 404 for an unknown family or user', async () => {
    const { setMember } = await setup();

    await expect(
      setMember.execute('nope', 'outsider', 'adult'),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      setMember.execute('f1', 'ghost', 'adult'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('answers 409 ALREADY_IN_FAMILY for a member of another family', async () => {
    const { setMember, h } = await setup();
    await h.families.createWithOwner(
      Family.create({ id: 'f2', name: 'Les Martin' }),
      'outsider',
    );

    await expect(
      setMember.execute('f1', 'outsider', 'adult'),
    ).rejects.toMatchObject({ response: { code: 'ALREADY_IN_FAMILY' } });
    expect((await h.families.findMembership('outsider'))?.familyId).toBe('f2');
  });

  it('answers 409 OWNER_IMMUTABLE for the owner, in this family or another', async () => {
    const { setMember, h } = await setup();
    await h.families.createWithOwner(
      Family.create({ id: 'f2', name: 'Les Martin' }),
      'outsider',
    );

    await expect(
      setMember.execute('f1', 'owner', 'child'),
    ).rejects.toMatchObject({ response: { code: 'OWNER_IMMUTABLE' } });
    // The owner of another family is "already in a family": nothing about him is revealed more.
    await expect(
      setMember.execute('f1', 'outsider', 'child'),
    ).rejects.toMatchObject({ response: { code: 'ALREADY_IN_FAMILY' } });
    expect((await h.families.findMembership('owner'))?.role).toBe('owner');
  });

  it('answers a clean error, never a 500, when the member vanishes between the insert and the read', async () => {
    const { setMember, h } = await setup();
    vi.spyOn(h.families, 'addMember').mockResolvedValue('taken');
    vi.spyOn(h.families, 'findMembership').mockResolvedValue(null);

    await expect(
      setMember.execute('f1', 'outsider', 'adult'),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('answers 404 when the family is dissolved during the add (foreign key)', async () => {
    const { setMember, h } = await setup();
    vi.spyOn(h.families, 'addMember').mockResolvedValue('missing');

    await expect(
      setMember.execute('f1', 'outsider', 'adult'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('AdminRemoveFamilyMemberUseCase', () => {
  it('cuts the access like the owner removal: membership first, then tokens, then webhook', async () => {
    const { removeMember, h } = await setup();
    await h.issueRefresh('child', 'app');
    const memberWhenNotified: boolean[] = [];
    vi.spyOn(h.notifier, 'notify').mockImplementation(async () => {
      memberWhenNotified.push(
        (await h.families.findMembership('child')) !== null,
      );
    });

    await removeMember.execute('f1', 'child');

    expect(memberWhenNotified).toEqual([false]);
    expect(await h.refreshTokens.findAllForUser('child')).toEqual([]);
  });

  it('answers 404 for someone who is not in this family and 409 OWNER_IMMUTABLE for the owner', async () => {
    const { removeMember, h } = await setup();

    await expect(removeMember.execute('f1', 'outsider')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(removeMember.execute('nope', 'child')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(removeMember.execute('f1', 'owner')).rejects.toMatchObject({
      response: { code: 'OWNER_IMMUTABLE' },
    });
    expect(await h.families.findMembership('owner')).not.toBeNull();
  });
});
