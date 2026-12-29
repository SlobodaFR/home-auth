export type FamilyRole = 'owner' | 'adult' | 'child';
export type AssignableRole = 'adult' | 'child';

const ROLE_LABELS: Record<FamilyRole, string> = {
  owner: 'Responsable',
  adult: 'Adulte',
  child: 'Enfant',
};

export function roleLabel(role: FamilyRole): string {
  return ROLE_LABELS[role];
}

/** "en tant qu'adulte" / "en tant qu'enfant": the words an invited child reads. */
export function roleSentence(role: AssignableRole): string {
  return role === 'adult' ? 'adulte' : 'enfant';
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Remaining validity in plain words ("encore 6 jours", "expire aujourd'hui"). */
export function expiryLabel(expiresAt: string, now: Date = new Date()): string {
  const left = new Date(expiresAt).getTime() - now.getTime();
  if (left <= 0) {
    return 'expirée';
  }
  const days = Math.ceil(left / DAY_MS);
  if (days <= 1) {
    return "expire aujourd'hui";
  }
  return `encore ${days.toString()} jours`;
}

/** Plain French for what the server refused, without leaking its (English) wording. */
export function familyErrorMessage(error: unknown): string {
  const status =
    error instanceof Error && 'status' in error
      ? (error as { status: unknown }).status
      : null;
  switch (status) {
    case 403:
      return "Tu n'as pas le droit de faire ça.";
    case 404:
      return "Cette invitation n'existe plus ou n'est plus valable.";
    case 409:
      return "Ce n'est pas possible : la limite est atteinte ou le responsable ne peut pas être modifié.";
    case 429:
      return "Trop d'invitations envoyées aujourd'hui. Réessaie demain.";
    default:
      return 'Un problème est survenu. Réessaie dans un instant.';
  }
}
