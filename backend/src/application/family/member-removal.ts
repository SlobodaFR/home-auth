import { ConflictException, NotFoundException } from '@nestjs/common';
import { FamilyRepository } from '../../domain/family/family.repository';
import { AccessRevocation } from '../access/access-revocation';
import { ConnectionDisposal } from '../connection/connection-disposal';

export function ownerImmutable(): ConflictException {
  return new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    code: 'OWNER_IMMUTABLE',
    message:
      'Le responsable de la famille ne peut ni partir, ni être retiré, ni changer de rôle.',
  });
}

export function screenRoleFixed(): ConflictException {
  return new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    code: 'SCREEN_ROLE_FIXED',
    message:
      'Retire d’abord ce compte de la famille, puis ajoute-le de nouveau.',
  });
}

/**
 * Membership is removed FIRST, so a refresh racing the removal already finds no access; then the
 * refresh tokens, then the webhook, only for the clients the user no longer reaches.
 */
export async function cutOffFamilyAccess(
  revocation: AccessRevocation,
  clientIds: string[],
  userId: string,
): Promise<void> {
  await revocation.revokeLostAccess(
    clientIds.map((clientId) => ({ userId, clientId })),
  );
}

/** Removes a member who is not the owner and cuts the access they lose. Shared by the owner and the admin. */
export async function removeFamilyMember(
  families: FamilyRepository,
  revocation: AccessRevocation,
  disposal: ConnectionDisposal,
  familyId: string,
  targetUserId: string,
): Promise<void> {
  const target = await families.findMembership(targetUserId);
  if (target?.familyId !== familyId) {
    throw new NotFoundException('No such member');
  }
  if (target.role === 'owner') {
    throw ownerImmutable();
  }
  // Read before the removal: a concurrent detach must not hide a client from the cut-off.
  const clientIds = await families.findClientIds(familyId);
  // Same for the member's own connections: the cascade deletes them with the membership.
  const ownConnections = await disposal.ownedBy(targetUserId);
  if (!(await families.removeMember(familyId, targetUserId))) {
    throw new NotFoundException('No such member');
  }
  await disposal.release(ownConnections);
  await cutOffFamilyAccess(revocation, clientIds, targetUserId);
}
