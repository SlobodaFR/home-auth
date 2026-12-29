import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { FamilyMember } from '../../domain/family/family-member';
import { FamilyRole } from '../../domain/family/family-role';
import { FamilyRepository } from '../../domain/family/family.repository';

/** The caller's membership, 404 outside any family, 403 when their role is not one of `allowed`. */
export async function requireMembership(
  families: FamilyRepository,
  userId: string,
  ...allowed: FamilyRole[]
): Promise<FamilyMember> {
  const membership = await families.findMembership(userId);
  if (!membership) {
    throw new NotFoundException({
      statusCode: 404,
      error: 'Not Found',
      code: 'NOT_IN_FAMILY',
      message: "Tu n'as pas de famille.",
    });
  }
  if (allowed.length > 0 && !allowed.includes(membership.role)) {
    throw new ForbiddenException({
      statusCode: 403,
      error: 'Forbidden',
      code: 'FAMILY_ROLE_REQUIRED',
      message: 'Ton rôle dans la famille ne permet pas cette action.',
    });
  }
  return membership;
}
