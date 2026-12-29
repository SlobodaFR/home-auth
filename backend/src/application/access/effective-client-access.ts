import { Injectable } from '@nestjs/common';
import { ClientAccessRepository } from '../../domain/client-access/client-access.repository';
import { FamilyRole } from '../../domain/family/family-role';
import { FamilyRepository } from '../../domain/family/family.repository';

export interface AccessDecision {
  allowed: boolean;
  /** The user's family when it is attached to the client (even if a grant also gives access). */
  family: { id: string; role: FamilyRole } | null;
}

export interface ClientMembersSnapshot {
  userIds: string[];
  /** Only for a client attached to at least one family. */
  families?: {
    id: string;
    members: { userId: string; role: FamilyRole }[];
  }[];
}

/**
 * The single place that decides who may use a client: an explicit grant (`client_access`) or
 * membership of a family attached to it. /authorize, both /token grants, /clients/members and
 * the removal flows all go through here, so they cannot disagree.
 */
@Injectable()
export class EffectiveClientAccess {
  constructor(
    private readonly explicitAccess: ClientAccessRepository,
    private readonly families: FamilyRepository,
  ) {}

  async resolve(userId: string, clientId: string): Promise<AccessDecision> {
    const membership = await this.families.findAttachedMembership(
      userId,
      clientId,
    );
    const family = membership
      ? { id: membership.familyId, role: membership.role }
      : null;
    if (family) {
      return { allowed: true, family };
    }
    return {
      allowed: await this.explicitAccess.exists(userId, clientId),
      family: null,
    };
  }

  async hasAccess(userId: string, clientId: string): Promise<boolean> {
    return (await this.resolve(userId, clientId)).allowed;
  }

  async listMembers(clientId: string): Promise<ClientMembersSnapshot> {
    const explicit = (await this.explicitAccess.findByClientId(clientId)).map(
      (entry) => entry.userId,
    );
    const familyIds = await this.families.findAttachedFamilyIds(clientId);
    if (familyIds.length === 0) {
      return { userIds: explicit };
    }
    const familyMembers =
      await this.families.findMembersAttachedToClient(clientId);
    const userIds = [
      ...new Set([...explicit, ...familyMembers.map((m) => m.userId)]),
    ];
    return {
      userIds,
      families: familyIds.map((id) => ({
        id,
        members: familyMembers
          .filter((member) => member.familyId === id)
          .map((member) => ({ userId: member.userId, role: member.role })),
      })),
    };
  }
}
