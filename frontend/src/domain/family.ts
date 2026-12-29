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
    case 503:
      return "La connexion à Google n'est pas disponible pour le moment.";
    case 429:
      return "Trop d'invitations envoyées aujourd'hui. Réessaie demain.";
    default:
      return 'Un problème est survenu. Réessaie dans un instant.';
  }
}

export type ConnectionStatus =
  | 'disconnected'
  | 'connected'
  | 'expired'
  | 'disabled';

const STATUS_LABELS: Record<ConnectionStatus, string> = {
  disconnected: 'Pas encore relié',
  connected: 'Relié',
  expired: "À relier de nouveau (l'accès a expiré)",
  disabled: 'Pas disponible pour le moment',
};

export function connectionStatusLabel(status: ConnectionStatus): string {
  return STATUS_LABELS[status];
}

export interface ConnectionNotice {
  kind: 'success' | 'error';
  message: string;
}

/** The notice the callback redirect asks for (`?google=ok|failed`); anything else shows none. */
export function googleNoticeFromParam(
  value: string | null,
): ConnectionNotice | null {
  if (value === 'ok') {
    return {
      kind: 'success',
      message: 'Google Agenda est relié à ta famille.',
    };
  }
  if (value === 'failed') {
    return {
      kind: 'error',
      message: "La liaison avec Google n'a pas abouti. Rien n'a été changé.",
    };
  }
  return null;
}
