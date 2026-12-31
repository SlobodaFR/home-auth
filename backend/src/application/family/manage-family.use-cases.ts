import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AssignableRole } from '../../domain/family/family-role';
import { FamilyRepository } from '../../domain/family/family.repository';
import { AccessRevocation } from '../access/access-revocation';
import { ConnectionDisposal } from '../connection/connection-disposal';
import { requireMembership } from './family-guard';
import {
  cutOffFamilyAccess,
  ownerImmutable,
  screenRoleFixed,
  removeFamilyMember,
} from './member-removal';
import { FamilyView, FamilyViewBuilder } from './family-view';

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
    if (target.role === 'screen') {
      throw screenRoleFixed();
    }
    if (
      !(await this.families.setRole(membership.familyId, targetUserId, role))
    ) {
      // Changed between the read and the UPDATE: say why.
      const now = await this.families.findMembership(targetUserId);
      if (now?.familyId === membership.familyId && now.role === 'owner') {
        throw ownerImmutable();
      }
      if (now?.familyId === membership.familyId && now.role === 'screen') {
        throw screenRoleFixed();
      }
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
    private readonly disposal: ConnectionDisposal,
  ) {}

  async execute(userId: string, targetUserId: string): Promise<void> {
    const membership = await requireMembership(this.families, userId, 'owner');
    await removeFamilyMember(
      this.families,
      this.revocation,
      this.disposal,
      membership.familyId,
      targetUserId,
    );
  }
}

@Injectable()
export class LeaveFamilyUseCase {
  constructor(
    private readonly families: FamilyRepository,
    private readonly revocation: AccessRevocation,
    private readonly disposal: ConnectionDisposal,
  ) {}

  /** Contract: `adult` only (the owner cannot leave, a child asks the owner to remove them). */
  async execute(userId: string): Promise<void> {
    const membership = await requireMembership(this.families, userId);
    if (membership.role === 'owner') {
      throw ownerImmutable();
    }
    // A screen cannot leave by itself either: only the owner or the administrator removes it.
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
    const ownConnections = await this.disposal.ownedBy(userId);
    if (!(await this.families.removeMember(membership.familyId, userId))) {
      throw new NotFoundException('No such member');
    }
    await this.disposal.release(ownConnections);
    await cutOffFamilyAccess(this.revocation, clientIds, userId);
  }
}
