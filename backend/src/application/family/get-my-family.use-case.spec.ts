import { familyHarness } from '../test/family-harness';
import { GetMyFamilyUseCase } from './get-my-family.use-case';

async function setup() {
  const h = await familyHarness();
  const useCase = new GetMyFamilyUseCase(h.families, h.viewBuilder);
  const me = (id: string) => id;
  return { h, useCase, me };
}

describe('GetMyFamilyUseCase', () => {
  it('answers no family for a user outside any family', async () => {
    const { useCase, me } = await setup();
    expect(await useCase.execute(me('outsider'))).toEqual({ family: null });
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
    expect(family).not.toHaveProperty('pendingInvitations');
  });

  it('lists the attached apps by name and origin of their first redirect URI', async () => {
    const { useCase, me } = await setup();

    const { family } = await useCase.execute(me('child'));

    expect(family?.apps).toEqual([
      { name: 'Mon appli', url: 'https://app.example.com' },
    ]);
  });
});
