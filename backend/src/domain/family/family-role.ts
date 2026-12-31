/**
 * `screen` is a shared device (a tablet on the wall), not a person. It is only given when the
 * administrator adds the account, and never changes afterwards: remove it and add it again.
 */
export const FAMILY_ROLES = ['owner', 'adult', 'child', 'screen'] as const;
export type FamilyRole = (typeof FAMILY_ROLES)[number];

/** What a role change, or the owner, may give: there is exactly one owner, and no one becomes a screen. */
export const ASSIGNABLE_ROLES = ['adult', 'child'] as const;
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

/** What the administrator may give when adding an account to a family. */
export const ADMIN_ADDABLE_ROLES = ['adult', 'child', 'screen'] as const;
export type AdminAddableRole = (typeof ADMIN_ADDABLE_ROLES)[number];

export function isFamilyRole(value: unknown): value is FamilyRole {
  return FAMILY_ROLES.includes(value as FamilyRole);
}

export function isAssignableRole(value: unknown): value is AssignableRole {
  return ASSIGNABLE_ROLES.includes(value as AssignableRole);
}
