import { Injectable } from '@nestjs/common';
import { ClientRepository } from '../../domain/client/client.repository';
import { FamilyInvitationRepository } from '../../domain/family/family-invitation.repository';
import { FamilyRole } from '../../domain/family/family-role';
import { FamilyRepository } from '../../domain/family/family.repository';
import { UserRepository } from '../../domain/user/user.repository';

export interface PendingInvitationView {
  id: string;
  email: string;
  name: string;
  role: 'adult' | 'child';
  expiresAt: Date;
}

export interface ReceivedInvitationView {
  id: string;
  familyName: string;
  invitedBy: string;
  role: 'adult' | 'child';
  expiresAt: Date;
}

export interface FamilyView {
  id: string;
  name: string;
  myRole: FamilyRole;
  members: { userId: string; name: string; role: FamilyRole }[];
  /** Only for the owner. */
  pendingInvitations?: PendingInvitationView[];
  apps: { name: string; url: string }[];
}

const ROLE_ORDER: Record<FamilyRole, number> = { owner: 0, adult: 1, child: 2 };

/** What a family member may see of their family. Never a member's e-mail. */
@Injectable()
export class FamilyViewBuilder {
  constructor(
    private readonly families: FamilyRepository,
    private readonly invitations: FamilyInvitationRepository,
    private readonly users: UserRepository,
    private readonly clients: ClientRepository,
  ) {}

  async build(familyId: string, myRole: FamilyRole): Promise<FamilyView> {
    const family = await this.families.findById(familyId);
    if (!family) {
      throw new Error('Family vanished while building its view');
    }
    const members = await Promise.all(
      (await this.families.findMembers(familyId)).map(async (member) => ({
        userId: member.userId,
        name: (await this.users.findById(member.userId))?.name ?? '',
        role: member.role,
      })),
    );
    members.sort(
      (a, b) =>
        ROLE_ORDER[a.role] - ROLE_ORDER[b.role] ||
        a.name.localeCompare(b.name, 'fr'),
    );
    const view: FamilyView = {
      id: family.id,
      name: family.name,
      myRole,
      members,
      apps: await this.apps(familyId),
    };
    if (myRole === 'owner') {
      view.pendingInvitations = (
        await this.invitations.findPendingByFamily(familyId, new Date())
      ).map((invitation) => ({
        id: invitation.id,
        email: invitation.email,
        name: invitation.name,
        role: invitation.role,
        expiresAt: invitation.expiresAt,
      }));
    }
    return view;
  }

  private async apps(
    familyId: string,
  ): Promise<{ name: string; url: string }[]> {
    const apps: { name: string; url: string }[] = [];
    for (const clientId of await this.families.findClientIds(familyId)) {
      const client = await this.clients.findById(clientId);
      const origin = client ? originOf(client.redirectUris[0]) : null;
      if (client && origin) {
        apps.push({ name: client.name, url: origin });
      }
    }
    return apps.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }
}

function originOf(uri: string | undefined): string | null {
  try {
    const { origin } = new URL(uri ?? '');
    return origin === 'null' ? null : origin;
  } catch {
    return null;
  }
}
