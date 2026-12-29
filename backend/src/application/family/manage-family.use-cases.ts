import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AssignableRole } from '../../domain/family/family-role';
import { FamilyRepository } from '../../domain/family/family.repository';
import { AccessRevocation } from '../access/access-revocation';
import { requireMembership } from './family-guard';
import { FamilyView, FamilyViewBuilder } from './family-view';

/**
 * Membership is removed FIRST, so a refresh racing the removal already finds no access; then the
 * refresh tokens, then the webhook, only for the clients the user no longer reaches.
 */
async function cutOffFamilyAccess(
  revocation: AccessRevocation,
  clientIds: string[],
  userId: string,
): Promise<void> {
  await revocation.revokeLostAccess(
    clientIds.map((clientId) => ({ userId, clientId })),
  );
}

@Injectable()
export class RenameFamilyUseCase {
  constructor(
    private readonly families: FamilyRepository,
    private readonly viewBuilder: FamilyViewBuilder,
  ) {}

  async execute(userId: string, name: string): Promise<FamilyView> {
    const membership = await requireMembership(this.families, userId, 'owner');
    const family = await this.families.findById(membership.familyId);
    if (!family) {
      throw new NotFoundException();
    }
    try {
      await this.families.save(family.rename(name));
    } catch (error: unknown) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'Invalid family name',
      );
    }
    return this.viewBuilder.build(membership.familyId, membership.role);
  }
}

@Injectable()
export class ChangeMemberRoleUseCase {
  constructor(
    private readonly families: FamilyRepository,
    private readonly viewBuilder: FamilyViewBuilder,
  ) {}

  async execute(
    userId: string,
    targetUserId: string,
    role: AssignableRole,
  ): Promise<FamilyView> {
    const membership = await requireMembership(this.families, userId, 'owner');
    const target = await this.families.findMembership(targetUserId);
    if (target?.familyId !== membership.familyId) {
      throw new NotFoundException('No such member');
    }
    if (target.role === 'owner') {
      throw ownerImmutable();
    }
    if (
      !(await this.families.setRole(membership.familyId, targetUserId, role))
    ) {
      throw new NotFoundException('No such member');
    }
    return this.viewBuilder.build(membership.familyId, membership.role);
  }
}

@Injectable()
export class RemoveMemberUseCase {
  constructor(
    private readonly families: FamilyRepository,
    private readonly revocation: AccessRevocation,
  ) {}

  async execute(userId: string, targetUserId: string): Promise<void> {
    const membership = await requireMembership(this.families, userId, 'owner');
    const target = await this.families.findMembership(targetUserId);
    if (target?.familyId !== membership.familyId) {
      throw new NotFoundException('No such member');
    }
    if (target.role === 'owner') {
      throw ownerImmutable();
    }
    // Read before the removal: a concurrent detach must not hide a client from the cut-off.
    const clientIds = await this.families.findClientIds(membership.familyId);
    if (
      !(await this.families.removeMember(membership.familyId, targetUserId))
    ) {
      throw new NotFoundException('No such member');
    }
    await cutOffFamilyAccess(this.revocation, clientIds, targetUserId);
  }
}

@Injectable()
export class LeaveFamilyUseCase {
  constructor(
    private readonly families: FamilyRepository,
    private readonly revocation: AccessRevocation,
  ) {}

  /** Contract: `adult` only (the owner cannot leave, a child asks the owner to remove them). */
  async execute(userId: string): Promise<void> {
    const membership = await requireMembership(this.families, userId);
    if (membership.role === 'owner') {
      throw ownerImmutable();
    }
    if (membership.role !== 'adult') {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        code: 'FAMILY_ROLE_REQUIRED',
        message: 'Demande au responsable de la famille de te retirer.',
      });
    }
    // Read before the removal: a concurrent detach must not hide a client from the cut-off.
    const clientIds = await this.families.findClientIds(membership.familyId);
    if (!(await this.families.removeMember(membership.familyId, userId))) {
      throw new NotFoundException('No such member');
    }
    await cutOffFamilyAccess(this.revocation, clientIds, userId);
  }
}

function ownerImmutable(): ConflictException {
  return new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    code: 'OWNER_IMMUTABLE',
    message:
      'Le responsable de la famille ne peut ni partir, ni être retiré, ni changer de rôle.',
  });
}
