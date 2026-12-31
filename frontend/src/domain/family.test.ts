import { describe, expect, it } from 'vitest';
import {
  connectionStatusLabel,
  cookidooErrorMessage,
  cookidooStatusLabel,
  providerStatus,
  familyErrorMessage,
  googleNoticeFromParam,
  googleNoticeScope,
  roleLabel,
  freeAccounts,
  sortMembers,
} from './family';
import { ApiError, ConnectionStatus } from '../infrastructure/api-client';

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
    ['SCREEN_ROLE_FIXED', "Retire d'abord ce compte"],
    ['ADMIN_CANNOT_BE_SCREEN', 'administrateur ne peut pas être un écran'],
    [
      'SCREEN_CANNOT_BE_ADMIN',
      'écran de famille ne peut pas être administrateur',
    ],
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

describe('cookidoo wording', () => {
  const refused = (status: number, code?: string) =>
    new ApiError('x', status, code);

  it('says nothing changed when the password is wrong', () => {
    const message = cookidooErrorMessage(refused(422, 'INVALID_CREDENTIALS'));
    expect(message).toContain("Rien n'a été changé");
  });

  it('asks to retry later when Cookidoo is unavailable', () => {
    expect(
      cookidooErrorMessage(refused(502, 'PROVIDER_UNAVAILABLE')),
    ).toContain('Réessaie plus tard');
  });

  it('asks to wait an hour after too many tries', () => {
    expect(cookidooErrorMessage(refused(429, 'RATE_LIMITED'))).toContain(
      'dans une heure',
    );
  });

  it('says the connection is off when disabled', () => {
    expect(
      cookidooErrorMessage(refused(503, 'CONNECTIONS_DISABLED')),
    ).toContain('Cookidoo');
  });

  it('refuses a child, and falls back for the rest', () => {
    expect(cookidooErrorMessage(refused(403))).toContain('adulte');
    expect(cookidooErrorMessage(refused(400))).toContain('adresse');
    expect(cookidooErrorMessage(new Error('boom'))).toContain('Réessaie');
  });

  it('never echoes the server message', () => {
    expect(
      cookidooErrorMessage(new ApiError('leaky-secret', 500)),
    ).not.toContain('leaky-secret');
  });

  it('labels the statuses, asking to type the password again when expired', () => {
    expect(cookidooStatusLabel('connected')).toBe('Relié');
    expect(cookidooStatusLabel('disconnected')).toBe('Pas encore relié');
    expect(cookidooStatusLabel('expired')).toContain('ressaisir');
    expect(cookidooStatusLabel('disabled')).toBe(
      'Pas disponible pour le moment',
    );
  });

  it('picks a provider status and ignores unknown providers', () => {
    const list: { provider: string; status: ConnectionStatus }[] = [
      { provider: 'google', status: 'connected' },
      { provider: 'cookidoo', status: 'expired' },
      { provider: 'other', status: 'connected' },
    ];
    expect(providerStatus(list, 'cookidoo')).toBe('expired');
    expect(providerStatus(list, 'google')).toBe('connected');
    expect(
      providerStatus([{ provider: 'google', status: 'connected' }], 'cookidoo'),
    ).toBe('disabled');
  });
});

describe('the screen role', () => {
  it('has its own label and comes last, after the children', () => {
    const members = sortMembers(
      [
        { userId: 'tablet', role: 'screen' as const },
        { userId: 'kid', role: 'child' as const },
        { userId: 'boss', role: 'owner' as const },
      ],
      (id) => id,
    );

    expect(roleLabel('screen')).toBe('Écran');
    expect(members.map((m) => m.userId)).toEqual(['boss', 'kid', 'tablet']);
  });
});
