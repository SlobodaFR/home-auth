import { Injectable } from '@nestjs/common';
import { FamilyInvitationRepository } from '../../domain/family/family-invitation.repository';
import { FamilyRepository } from '../../domain/family/family.repository';
import { UserRepository } from '../../domain/user/user.repository';
import {
  FamilyView,
  FamilyViewBuilder,
  ReceivedInvitationView,
} from './family-view';

export interface SessionIdentity {
  id: string;
  email: string;
}

@Injectable()
export class GetMyFamilyUseCase {
  constructor(
    private readonly families: FamilyRepository,
    private readonly invitations: FamilyInvitationRepository,
    private readonly users: UserRepository,
    private readonly viewBuilder: FamilyViewBuilder,
  ) {}

  async execute(user: SessionIdentity): Promise<{
    family: FamilyView | null;
    invitations: ReceivedInvitationView[];
  }> {
    const membership = await this.families.findMembership(user.id);
    const family = membership
      ? await this.viewBuilder.build(membership.familyId, membership.role)
      : null;
    const received: ReceivedInvitationView[] = [];
    for (const invitation of await this.invitations.findPendingByEmail(
      user.email.toLowerCase(),
      new Date(),
    )) {
      const target = await this.families.findById(invitation.familyId);
      if (!target) {
        continue;
      }
      received.push({
        id: invitation.id,
        familyName: target.name,
        invitedBy:
          (await this.users.findById(invitation.invitedByUserId))?.name ?? '',
        role: invitation.role,
        expiresAt: invitation.expiresAt,
      });
    }
    return { family, invitations: received };
  }
}
