import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ClientAccess } from '../../domain/client-access/client-access';
import { Family } from '../../domain/family/family';
import { connectionHarness } from '../test/connection-harness';
import {
  ChangeMemberRoleUseCase,
  LeaveFamilyUseCase,
  RemoveMemberUseCase,
  RenameFamilyUseCase,
} from './manage-family.use-cases';

async function setup() {
  const h = await connectionHarness();
  return {
    h,
    rename: new RenameFamilyUseCase(h.families, h.viewBuilder),
    changeRole: new ChangeMemberRoleUseCase(h.families, h.viewBuilder),
    remove: new RemoveMemberUseCase(h.families, h.revocation, h.disposal),
    leave: new LeaveFamilyUseCase(h.families, h.revocation, h.disposal),
  };
}

describe('RenameFamilyUseCase', () => {
  it('lets the owner rename', async () => {
    const { rename } = await setup();
    expect((await rename.execute('owner', ' Les Martin ')).name).toBe(
      'Les Martin',
    );
  });

  it('refuses an adult, a child, and someone outside a family', async () => {
    const { rename } = await setup();
    await expect(rename.execute('adult', 'X')).rejects.toThrow(
      ForbiddenException,
    );
    await expect(rename.execute('child', 'X')).rejects.toThrow(
      ForbiddenException,
    );
    await expect(rename.execute('outsider', 'X')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('rejects an invalid name as a bad request', async () => {
    const { rename } = await setup();
    await expect(rename.execute('owner', '  ')).rejects.toMatchObject({
      status: 400,
    });
  });
});

describe('ChangeMemberRoleUseCase', () => {
  it('lets the owner change a role', async () => {
    const { changeRole } = await setup();
    const view = await changeRole.execute('owner', 'child', 'adult');
    expect(view.members.find((m) => m.userId === 'child')?.role).toBe('adult');
  });

  it('never changes the owner, not even by the owner (409)', async () => {
    const { changeRole } = await setup();
    await expect(changeRole.execute('owner', 'owner', 'adult')).rejects.toThrow(
      ConflictException,
    );
  });

  it('never changes a screen (409 SCREEN_ROLE_FIXED), even when it became one between the read and the UPDATE', async () => {
    const { changeRole, h } = await setup();
    await h.addScreen();
    const refused = await changeRole
      .execute('owner', 'tablet', 'adult')
      .catch((e: unknown) => e);
    vi.spyOn(h.families, 'setRole').mockResolvedValue(false);
    const read = vi.spyOn(h.families, 'findMembership');
    read.mockResolvedValueOnce(await h.families.findMembership('owner'));
    read.mockResolvedValueOnce(await h.families.findMembership('child'));
    read.mockResolvedValueOnce({
      familyId: 'f1',
      userId: 'child',
      role: 'screen',
    } as never);
    const raced = await changeRole
      .execute('owner', 'child', 'adult')
      .catch((e: unknown) => e);

    expect((refused as ConflictException).getResponse()).toMatchObject({
      code: 'SCREEN_ROLE_FIXED',
    });
    expect((raced as ConflictException).getResponse()).toMatchObject({
      code: 'SCREEN_ROLE_FIXED',
    });
  });

  it('is reserved to the owner', async () => {
    const { changeRole } = await setup();
    await expect(changeRole.execute('adult', 'child', 'adult')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('answers 404 for someone who is not in the family', async () => {
    const { changeRole } = await setup();
    await expect(
      changeRole.execute('owner', 'outsider', 'adult'),
    ).rejects.toThrow(NotFoundException);
  });

  it('does not reach into another family', async () => {
    const { h, changeRole } = await setup();
    await h.families.createWithOwner(
      Family.create({ id: 'f2', name: 'Autres' }),
      'outsider',
    );
    await expect(
      changeRole.execute('owner', 'outsider', 'adult'),
    ).rejects.toThrow(NotFoundException);
  });
});

describe('RemoveMemberUseCase', () => {
  it('removes the membership first, then cuts off the refresh tokens, then notifies', async () => {
    const { h, remove } = await setup();
    await h.issueRefresh('child', 'app');
    await h.issueRefresh('child', 'other');
    const seenByWebhook: { member: boolean; tokens: number }[] = [];
    vi.spyOn(h.notifier, 'notify').mockImplementation(async () => {
      seenByWebhook.push({
        member: (await h.families.findMembership('child')) !== null,
        tokens: (await h.refreshTokens.findAllForUser('child')).filter(
          (t) => t.clientId === 'app',
        ).length,
      });
    });

    await remove.execute('owner', 'child');

    expect(seenByWebhook).toEqual([{ member: false, tokens: 0 }]);
    expect(
      (await h.refreshTokens.findAllForUser('child')).map((t) => t.clientId),
    ).toEqual(['other']);
    expect(await h.clientAccess.hasAccess('child', 'app')).toBe(false);
  });

  it('sends access_revoked to the clients of the family only', async () => {
    const { h, remove } = await setup();

    await remove.execute('owner', 'adult');

    expect(h.notifier.calls).toEqual([
      {
        url: 'https://app.example.com/hook',
        payload: { userId: 'adult', event: 'access_revoked' },
        secrets: ['whsec'],
      },
    ]);
  });

  it('does not touch a user who keeps an explicit grant', async () => {
    const { h, remove } = await setup();
    await h.explicitAccess.grant(
      ClientAccess.create({ userId: 'adult', clientId: 'app' }),
    );
    await h.issueRefresh('adult', 'app');

    await remove.execute('owner', 'adult');

    expect(h.notifier.calls).toEqual([]);
    expect(await h.refreshTokens.findAllForUser('adult')).toHaveLength(1);
  });

  it('refuses to remove the owner (409) and changes nothing', async () => {
    const { h, remove } = await setup();
    await expect(remove.execute('owner', 'owner')).rejects.toThrow(
      ConflictException,
    );
    expect(await h.families.findMembership('owner')).not.toBeNull();
    expect(h.notifier.calls).toEqual([]);
  });

  it('is reserved to the owner and answers 404 for a stranger', async () => {
    const { remove } = await setup();
    await expect(remove.execute('adult', 'child')).rejects.toThrow(
      ForbiddenException,
    );
    await expect(remove.execute('owner', 'outsider')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('is idempotent in effect: a second removal is a 404 and sends nothing more', async () => {
    const { h, remove } = await setup();
    await remove.execute('owner', 'child');
    await expect(remove.execute('owner', 'child')).rejects.toThrow(
      NotFoundException,
    );
    expect(h.notifier.calls).toHaveLength(1);
  });
});

describe('LeaveFamilyUseCase', () => {
  it('lets an adult leave and cuts the family access', async () => {
    const { h, leave } = await setup();
    await h.issueRefresh('adult', 'app');

    await leave.execute('adult');

    expect(await h.families.findMembership('adult')).toBeNull();
    expect(await h.refreshTokens.findAllForUser('adult')).toEqual([]);
    expect(h.notifier.calls).toHaveLength(1);
  });

  it('refuses the owner (409)', async () => {
    const { leave } = await setup();
    await expect(leave.execute('owner')).rejects.toThrow(ConflictException);
  });

  it('is reserved to adults, as the contract says: a child asks the owner', async () => {
    const { h, leave } = await setup();
    await expect(leave.execute('child')).rejects.toThrow(ForbiddenException);
    expect(await h.families.findMembership('child')).not.toBeNull();
  });

  it('refuses a screen (403): only the owner or the administrator removes it', async () => {
    const { h, leave } = await setup();
    await h.addScreen();

    await expect(leave.execute('tablet')).rejects.toThrow(ForbiddenException);
    expect(await h.families.findMembership('tablet')).not.toBeNull();
  });

  it('answers 404 outside a family', async () => {
    const { leave } = await setup();
    await expect(leave.execute('outsider')).rejects.toThrow(NotFoundException);
  });
});
