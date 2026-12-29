import { describe, expect, it } from 'vitest';
import {
  connectionStatusLabel,
  familyErrorMessage,
  googleNoticeFromParam,
  googleNoticeScope,
  roleLabel,
  freeAccounts,
  sortMembers,
} from './family';
import { ApiError } from '../infrastructure/api-client';

describe('family wording', () => {
  it('names the roles in French', () => {
    expect(roleLabel('owner')).toBe('Responsable');
    expect(roleLabel('adult')).toBe('Adulte');
    expect(roleLabel('child')).toBe('Enfant');
  });
});

describe('familyErrorMessage', () => {
  it.each([
    [403, "Tu n'as pas le droit"],
    [404, "n'existe plus"],
    [409, "n'est pas possible"],
    [500, 'Un problème est survenu'],
  ])('explains a %i in plain French', (status, expected) => {
    expect(familyErrorMessage(new ApiError('English text', status))).toContain(
      expected,
    );
  });

  it.each([
    ['MEMBERSHIP_CHANGED', 'a changé entre-temps'],
    ['ALREADY_IN_FAMILY', 'déjà partie d'],
    ['OWNER_IMMUTABLE', 'responsable'],
  ])('explains the %s conflict', (code, expected) => {
    expect(
      familyErrorMessage(new ApiError('English text', 409, code)),
    ).toContain(expected);
  });

  it('never shows the server wording', () => {
    expect(
      familyErrorMessage(new ApiError('Family not found', 404)),
    ).not.toContain('Family');
    expect(familyErrorMessage(new Error('boom'))).toContain('Un problème');
  });
});

describe('Google connection helpers', () => {
  it('says each status in words', () => {
    expect(connectionStatusLabel('disconnected')).toBe('Pas encore relié');
    expect(connectionStatusLabel('connected')).toBe('Relié');
    expect(connectionStatusLabel('expired')).toBe(
      "À relier de nouveau (l'accès a expiré)",
    );
    expect(connectionStatusLabel('disabled')).toBe(
      'Pas disponible pour le moment',
    );
  });

  it('turns the callback parameter into a notice', () => {
    expect(googleNoticeFromParam('ok')?.kind).toBe('success');
    expect(googleNoticeFromParam('failed')).toEqual({
      kind: 'error',
      message: "La liaison avec Google n'a pas abouti. Rien n'a été changé.",
    });
    expect(googleNoticeFromParam(null)).toBeNull();
    expect(googleNoticeFromParam('<b>x</b>')).toBeNull();
  });

  it('adapts the notice to the personal account', () => {
    expect(googleNoticeFromParam('ok', 'mine')).toEqual({
      kind: 'success',
      message: 'Ton compte Google Agenda est relié.',
    });
    expect(googleNoticeFromParam('failed', 'mine')).toEqual({
      kind: 'error',
      message:
        "La liaison de ton compte Google Agenda n'a pas abouti. Rien n'a été changé.",
    });
    expect(googleNoticeFromParam(null, 'mine')).toBeNull();
    expect(googleNoticeFromParam('ok', null)).toEqual(
      googleNoticeFromParam('ok'),
    );
    expect(googleNoticeFromParam('ok', 'other')).toEqual(
      googleNoticeFromParam('ok'),
    );
  });

  it('knows which block a notice belongs to', () => {
    expect(googleNoticeScope('mine')).toBe('mine');
    expect(googleNoticeScope(null)).toBe('family');
    expect(googleNoticeScope('x')).toBe('family');
  });

  it('explains a disabled provider', () => {
    expect(
      familyErrorMessage(Object.assign(new Error('x'), { status: 503 })),
    ).toContain('pas disponible');
  });
});

describe('sortMembers', () => {
  it('puts the owner first, then adults, then children, by name, without touching the input', () => {
    const members = [
      { userId: 'Zoé', role: 'child' as const },
      { userId: 'Élise', role: 'child' as const },
      { userId: 'Bob', role: 'adult' as const },
      { userId: 'Zed', role: 'owner' as const },
    ];
    expect(sortMembers(members, (id) => id).map((m) => m.userId)).toEqual([
      'Zed',
      'Bob',
      'Élise',
      'Zoé',
    ]);
    expect(members[0].userId).toBe('Zoé');
  });
});

describe('freeAccounts', () => {
  const users = [{ id: 'u1' }, { id: 'u2' }, { id: 'u3' }];

  it('keeps the accounts that are in no family, owners included in the exclusion', () => {
    const families = [
      {
        ownerUserId: 'u1',
        members: [
          { userId: 'u1', role: 'owner' as const },
          { userId: 'u2', role: 'child' as const },
        ],
      },
    ];
    expect(freeAccounts(users, families)).toEqual([{ id: 'u3' }]);
  });

  it('keeps everyone when there is no family', () => {
    expect(freeAccounts(users, [])).toEqual(users);
  });
});
