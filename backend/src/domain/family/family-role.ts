export const FAMILY_ROLES = ['owner', 'adult', 'child'] as const;
export type FamilyRole = (typeof FAMILY_ROLES)[number];

/** Roles a role change, or the admin adding a member, may give: there is exactly one owner. */
export const ASSIGNABLE_ROLES = ['adult', 'child'] as const;
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

export function isFamilyRole(value: unknown): value is FamilyRole {
  return FAMILY_ROLES.includes(value as FamilyRole);
}

export function isAssignableRole(value: unknown): value is AssignableRole {
  return ASSIGNABLE_ROLES.includes(value as AssignableRole);
}
