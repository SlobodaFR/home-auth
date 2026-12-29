import { describe, expect, it } from 'vitest';
import {
  connectionStatusLabel,
  expiryLabel,
  familyErrorMessage,
  googleNoticeFromParam,
  roleLabel,
  roleSentence,
} from './family';
import { ApiError } from '../infrastructure/api-client';

describe('family wording', () => {
  it('names the roles in French', () => {
    expect(roleLabel('owner')).toBe('Responsable');
    expect(roleLabel('adult')).toBe('Adulte');
    expect(roleLabel('child')).toBe('Enfant');
    expect(roleSentence('adult')).toBe('adulte');
    expect(roleSentence('child')).toBe('enfant');
  });

  it('says how long an invitation stays valid', () => {
    const now = new Date('2026-01-01T10:00:00Z');
    const at = (ms: number) => new Date(now.getTime() + ms).toISOString();
    const day = 24 * 3600 * 1000;
    expect(expiryLabel(at(7 * day), now)).toBe('encore 7 jours');
    expect(expiryLabel(at(2 * day - 1000), now)).toBe('encore 2 jours');
    expect(expiryLabel(at(3600 * 1000), now)).toBe("expire aujourd'hui");
    expect(expiryLabel(at(-1), now)).toBe('expirée');
  });
});

describe('familyErrorMessage', () => {
  it.each([
    [403, "Tu n'as pas le droit"],
    [404, "n'existe plus"],
    [409, 'limite'],
    [429, "Trop d'invitations"],
    [500, 'Un problème est survenu'],
  ])('explains a %i in plain French', (status, expected) => {
    expect(familyErrorMessage(new ApiError('English text', status))).toContain(
      expected,
    );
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

  it('explains a disabled provider', () => {
    expect(
      familyErrorMessage(Object.assign(new Error('x'), { status: 503 })),
    ).toContain('pas disponible');
  });
});
