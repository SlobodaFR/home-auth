import {
  FamilyInvitation,
  INVITATION_TTL_MS,
  MAX_INVITATIONS_PER_DAY,
  MAX_PENDING_INVITATIONS,
} from './family-invitation';

const NOW = new Date('2026-01-01T10:00:00Z');

function issue(overrides: Record<string, unknown> = {}) {
  return FamilyInvitation.issue({
    id: 'i1',
    familyId: 'f1',
    email: ' Alice@Example.com ',
    name: ' Alice ',
    role: 'adult',
    invitedByUserId: 'u1',
    now: NOW,
    ...overrides,
  });
}

describe('FamilyInvitation', () => {
  it('lives 7 days, starts pending, normalizes email and name', () => {
    const invitation = issue();
    expect(invitation.email).toBe('alice@example.com');
    expect(invitation.name).toBe('Alice');
    expect(invitation.status).toBe('pending');
    expect(invitation.expiresAt.getTime() - NOW.getTime()).toBe(
      7 * 24 * 60 * 60 * 1000,
    );
    expect(INVITATION_TTL_MS).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it('exposes the limits of the contract', () => {
    expect(MAX_PENDING_INVITATIONS).toBe(10);
    expect(MAX_INVITATIONS_PER_DAY).toBe(20);
  });

  it('is pending until its expiry, included', () => {
    const invitation = issue();
    expect(invitation.isPending(NOW)).toBe(true);
    expect(invitation.isPending(invitation.expiresAt)).toBe(true);
    expect(
      invitation.isPending(new Date(invitation.expiresAt.getTime() + 1)),
    ).toBe(false);
  });

  it('is not pending once resolved', () => {
    for (const status of ['accepted', 'declined', 'cancelled'] as const) {
      expect(
        FamilyInvitation.fromPersistence({
          ...issue().toProps(),
          status,
        }).isPending(NOW),
      ).toBe(false);
    }
  });

  it('only invites adults and children', () => {
    expect(() => issue({ role: 'owner' })).toThrow('role');
    expect(issue({ role: 'child' }).role).toBe('child');
  });

  it('rejects an invalid email or name', () => {
    expect(() => issue({ email: 'nope' })).toThrow('email');
    expect(() => issue({ name: '  ' })).toThrow('name');
    expect(() => issue({ name: 'x'.repeat(51) })).toThrow('name');
  });
});
