import { FamilyInvitation } from '../../domain/family/family-invitation';
import { familyHarness } from '../test/family-harness';
import { GetMyFamilyUseCase } from './get-my-family.use-case';

async function setup() {
  const h = await familyHarness();
  const useCase = new GetMyFamilyUseCase(
    h.families,
    h.invitations,
    h.users,
    h.viewBuilder,
  );
  const me = (id: string) => ({ id, email: `${id}@example.com` });
  return { h, useCase, me };
}

describe('GetMyFamilyUseCase', () => {
  it('answers no family and no invitation for a user outside any family', async () => {
    const { useCase, me } = await setup();
    expect(await useCase.execute(me('outsider'))).toEqual({
      family: null,
      invitations: [],
    });
  });

  it('shows members with their roles, without any email', async () => {
    const { useCase, me } = await setup();

    const { family } = await useCase.execute(me('adult'));

    expect(family).toMatchObject({
      id: 'f1',
      name: 'Les Dupont',
      myRole: 'adult',
      members: [
        { userId: 'owner', name: 'Olivia', role: 'owner' },
        { userId: 'adult', name: 'Adam', role: 'adult' },
        { userId: 'child', name: 'Chloé', role: 'child' },
      ],
    });
    expect(JSON.stringify(family)).not.toContain('@');
  });

  it('lists the attached apps by name and origin of their first redirect URI', async () => {
    const { useCase, me } = await setup();

    const { family } = await useCase.execute(me('child'));

    expect(family?.apps).toEqual([
      { name: 'Mon appli', url: 'https://app.example.com' },
    ]);
  });

  it('shows pending invitations to the owner only', async () => {
    const { h, useCase, me } = await setup();
    await h.invitations.replacePending(
      FamilyInvitation.issue({
        id: 'inv-1',
        familyId: 'f1',
        email: 'new@example.com',
        name: 'Nina',
        role: 'child',
        invitedByUserId: 'owner',
      }),
    );

    const owner = await useCase.execute(me('owner'));
    const adult = await useCase.execute(me('adult'));

    expect(owner.family?.pendingInvitations).toEqual([
      expect.objectContaining({
        id: 'inv-1',
        email: 'new@example.com',
        name: 'Nina',
        role: 'child',
        expiresAt: expect.any(Date),
      }),
    ]);
    expect(adult.family).not.toHaveProperty('pendingInvitations');
  });

  it('shows the invitations received by the address of the session', async () => {
    const { h, useCase, me } = await setup();
    await h.invitations.replacePending(
      FamilyInvitation.issue({
        id: 'inv-2',
        familyId: 'f1',
        email: 'outsider@example.com',
        name: 'Xavier',
        role: 'adult',
        invitedByUserId: 'owner',
      }),
    );

    const mine = await useCase.execute(me('outsider'));
    const other = await useCase.execute(me('adult'));

    expect(mine.invitations).toEqual([
      {
        id: 'inv-2',
        familyName: 'Les Dupont',
        invitedBy: 'Olivia',
        role: 'adult',
        expiresAt: expect.any(Date),
      },
    ]);
    expect(other.invitations).toEqual([]);
  });

  it('hides cancelled and expired invitations', async () => {
    const { h, useCase, me } = await setup();
    await h.invitations.replacePending(
      FamilyInvitation.issue({
        id: 'cancelled',
        familyId: 'f1',
        email: 'outsider@example.com',
        name: 'X',
        role: 'adult',
        invitedByUserId: 'owner',
      }),
    );
    await h.invitations.cancel('cancelled', 'f1');
    await h.invitations.replacePending(
      FamilyInvitation.issue({
        id: 'old',
        familyId: 'f1',
        email: 'outsider@example.com',
        name: 'X',
        role: 'adult',
        invitedByUserId: 'owner',
        now: new Date(Date.now() - 8 * 24 * 3600 * 1000),
      }),
    );

    expect((await useCase.execute(me('outsider'))).invitations).toEqual([]);
  });
});
