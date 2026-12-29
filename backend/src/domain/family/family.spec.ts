import { Family } from './family';
import { FamilyMember } from './family-member';

describe('Family', () => {
  it('trims the name', () => {
    expect(Family.create({ id: 'f1', name: '  Les Dupont ' }).name).toBe(
      'Les Dupont',
    );
  });

  it.each(['', '   ', 'x'.repeat(61)])('rejects the name %j', (name) => {
    expect(() => Family.create({ id: 'f1', name })).toThrow('Family name');
  });

  it('rejects an empty id', () => {
    expect(() => Family.create({ id: ' ', name: 'A' })).toThrow('id');
  });

  it('renames with the same rules', () => {
    const family = Family.create({ id: 'f1', name: 'A' });
    expect(family.rename(' B ').name).toBe('B');
    expect(() => family.rename('')).toThrow('Family name');
  });
});

describe('FamilyMember', () => {
  it('accepts the three roles', () => {
    for (const role of ['owner', 'adult', 'child'] as const) {
      expect(
        FamilyMember.create({ familyId: 'f1', userId: 'u1', role }).role,
      ).toBe(role);
    }
  });

  it('rejects an unknown role and empty ids', () => {
    expect(() =>
      FamilyMember.create({
        familyId: 'f1',
        userId: 'u1',
        role: 'boss' as never,
      }),
    ).toThrow('role');
    expect(() =>
      FamilyMember.create({ familyId: '', userId: 'u1', role: 'adult' }),
    ).toThrow('ids');
  });
});
