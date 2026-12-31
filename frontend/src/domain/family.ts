export type FamilyRole = 'owner' | 'adult' | 'child' | 'screen';
/** What the owner may give. */
export type AssignableRole = 'adult' | 'child';
/** What the administrator may give when adding an account (`screen` is never changed afterwards). */
export type AdminAddableRole = AssignableRole | 'screen';

const ROLE_LABELS: Record<FamilyRole, string> = {
  owner: 'Responsable',
  adult: 'Adulte',
  child: 'Enfant',
  screen: 'Écran',
};

/** One line for the administrator and the owner: what an « Écran » is. */
export const SCREEN_ROLE_EXPLANATION =
  'Écran : un appareil partagé, comme une tablette au mur. Il ne voit que ce que toute la famille peut voir.';

export function roleLabel(role: FamilyRole): string {
  return ROLE_LABELS[role];
}

/** Accounts that belong to no family at all: the only ones an admin can add to one. */
export function freeAccounts<T extends { id: string }>(
  users: T[],
  families: { members: { userId: string }[] }[],
): T[] {
  const taken = new Set(
    families.flatMap((family) => family.members.map((m) => m.userId)),
  );
  return users.filter((user) => !taken.has(user.id));
}

const ROLE_ORDER: Record<FamilyRole, number> = {
  owner: 0,
  adult: 1,
  child: 2,
  screen: 3,
};

/** The owner first, then adults, children and screens; by name within a role. */
export function sortMembers<T extends { userId: string; role: FamilyRole }>(
  members: T[],
  nameOf: (userId: string) => string,
): T[] {
  return [...members].sort(
    (a, b) =>
      ROLE_ORDER[a.role] - ROLE_ORDER[b.role] ||
      nameOf(a.userId).localeCompare(nameOf(b.userId), 'fr'),
  );
}

/** Plain French for what the server refused, without leaking its (English) wording. */
export function familyErrorMessage(error: unknown): string {
  const status =
    error instanceof Error && 'status' in error
      ? (error as { status: unknown }).status
      : null;
  const code =
    error instanceof Error && 'code' in error
      ? (error as { code: unknown }).code
      : null;
  if (code === 'ALREADY_IN_FAMILY') {
    return "Ce compte fait déjà partie d'une autre famille.";
  }
  if (code === 'OWNER_IMMUTABLE') {
    return 'Le responsable de la famille ne peut être ni modifié ni retiré.';
  }
  if (code === 'SCREEN_ROLE_FIXED') {
    return "Le rôle d'un écran ne change pas. Retire d'abord ce compte de la famille, puis ajoute-le de nouveau.";
  }
  if (code === 'ADMIN_CANNOT_BE_SCREEN') {
    return 'Un administrateur ne peut pas être un écran.';
  }
  if (code === 'SCREEN_CANNOT_BE_ADMIN') {
    return 'Un écran de famille ne peut pas être administrateur.';
  }
  if (code === 'MEMBERSHIP_CHANGED') {
    return 'La famille a changé entre-temps. Réessaie.';
  }
  switch (status) {
    case 403:
      return "Tu n'as pas le droit de faire ça.";
    case 404:
      return "Cette famille ou ce compte n'existe plus.";
    case 409:
      return "Ce n'est pas possible pour le moment.";
    case 503:
      return "La connexion à Google n'est pas disponible pour le moment.";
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

export type ConnectionScope = 'family' | 'mine';

/** `&account=mine` in the callback redirect means the personal account; anything else, the family's. */
export function googleNoticeScope(account: string | null): ConnectionScope {
  return account === 'mine' ? 'mine' : 'family';
}

/** The notice the callback redirect asks for (`?google=ok|failed[&account=mine]`); anything else shows none. */
export function googleNoticeFromParam(
  value: string | null,
  account: string | null = null,
): ConnectionNotice | null {
  const mine = googleNoticeScope(account) === 'mine';
  if (value === 'ok') {
    return {
      kind: 'success',
      message: mine
        ? 'Ton compte Google Agenda est relié.'
        : 'Google Agenda est relié à ta famille.',
    };
  }
  if (value === 'failed') {
    return {
      kind: 'error',
      message: mine
        ? "La liaison de ton compte Google Agenda n'a pas abouti. Rien n'a été changé."
        : "La liaison avec Google n'a pas abouti. Rien n'a été changé.",
    };
  }
  return null;
}

/** Status of one provider in the list; a provider the server did not list is off for us. */
export function providerStatus(
  connections: { provider: string; status: ConnectionStatus }[],
  provider: string,
): ConnectionStatus {
  return (
    connections.find((connection) => connection.provider === provider)
      ?.status ?? 'disabled'
  );
}

const COOKIDOO_STATUS_LABELS: Record<ConnectionStatus, string> = {
  ...STATUS_LABELS,
  expired: 'Mot de passe à ressaisir',
};

export function cookidooStatusLabel(status: ConnectionStatus): string {
  return COOKIDOO_STATUS_LABELS[status];
}

/** Plain French for a refused Cookidoo link. Never echoes the server's wording. */
export function cookidooErrorMessage(error: unknown): string {
  const status =
    error instanceof Error && 'status' in error
      ? (error as { status: unknown }).status
      : null;
  const code =
    error instanceof Error && 'code' in error
      ? (error as { code: unknown }).code
      : null;
  if (code === 'INVALID_CREDENTIALS') {
    return "Cookidoo a refusé cette adresse e-mail ou ce mot de passe. Rien n'a été changé.";
  }
  if (code === 'PROVIDER_UNAVAILABLE') {
    return "Cookidoo ne répond pas pour le moment. Réessaie plus tard : rien n'a été changé.";
  }
  if (code === 'RATE_LIMITED') {
    return "Trop d'essais refusés. Réessaie dans une heure.";
  }
  if (code === 'CONNECTIONS_DISABLED') {
    return "La connexion à Cookidoo n'est pas disponible pour le moment.";
  }
  if (status === 403) {
    return 'Seuls les adultes de la famille peuvent relier Cookidoo.';
  }
  if (status === 400) {
    return "Vérifie l'adresse e-mail et le mot de passe saisis.";
  }
  return 'Un problème est survenu. Réessaie dans un instant.';
}
