import { randomUUID } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ClientRepository } from '../../domain/client/client.repository';
import { Family } from '../../domain/family/family';
import { AdminAddableRole, FamilyRole } from '../../domain/family/family-role';
import { FamilyRepository } from '../../domain/family/family.repository';
import { UserRepository } from '../../domain/user/user.repository';
import { ConnectionDisposal } from '../connection/connection-disposal';
import { AccessRevocation } from '../access/access-revocation';
import {
  ownerImmutable,
  removeFamilyMember,
  screenRoleFixed,
} from './member-removal';

export interface AdminFamilyView {
  id: string;
  name: string;
  ownerUserId: string;
  members: { userId: string; role: FamilyRole }[];
  clientIds: string[];
}

async function requireFamily(
  families: FamilyRepository,
  id: string,
): Promise<Family> {
  const family = await families.findById(id);
  if (!family) {
    throw new NotFoundException(`Family ${id} not found`);
  }
  return family;
}

@Injectable()
export class ListFamiliesUseCase {
  constructor(private readonly families: FamilyRepository) {}

  async execute(): Promise<AdminFamilyView[]> {
    const [all, members, attachments] = await Promise.all([
      this.families.findAll(),
      this.families.findAllMembers(),
      this.families.findAllAttachments(),
    ]);
    return all.map((family) => {
      const own = members.filter((member) => member.familyId === family.id);
      return {
        id: family.id,
        name: family.name,
        ownerUserId:
          own.find((member) => member.role === 'owner')?.userId ?? '',
        members: own.map(({ userId, role }) => ({ userId, role })),
        clientIds: attachments
          .filter((item) => item.familyId === family.id)
          .map((item) => item.clientId),
      };
    });
  }
}

@Injectable()
export class CreateFamilyUseCase {
  constructor(
    private readonly families: FamilyRepository,
    private readonly users: UserRepository,
  ) {}

  async execute(input: {
    name: string;
    ownerUserId: string;
  }): Promise<AdminFamilyView> {
    let family: Family;
    try {
      family = Family.create({ id: randomUUID(), name: input.name });
    } catch (error: unknown) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'Invalid family',
      );
    }
    if (!(await this.users.findById(input.ownerUserId))) {
      throw new NotFoundException(`User ${input.ownerUserId} not found`);
    }
    if (!(await this.families.createWithOwner(family, input.ownerUserId))) {
      throw alreadyInFamily();
    }
    return {
      id: family.id,
      name: family.name,
      ownerUserId: input.ownerUserId,
      members: [{ userId: input.ownerUserId, role: 'owner' }],
      clientIds: [],
    };
  }
}

@Injectable()
export class DissolveFamilyUseCase {
  constructor(
    private readonly families: FamilyRepository,
    private readonly revocation: AccessRevocation,
    private readonly connectionDisposal: ConnectionDisposal,
  ) {}

  /**
   * The family's provider connections are revoked at the provider first (best effort: a provider
   * that is down never blocks the dissolution). Members, attachments and connections
   * then go (database cascade); the refresh tokens and webhooks follow, only for members who keep
   * no other access.
   */
  async execute(familyId: string): Promise<void> {
    await requireFamily(this.families, familyId);
    const members = await this.families.findMembers(familyId);
    const clientIds = await this.families.findClientIds(familyId);
    await this.connectionDisposal.revokeForFamily(familyId);
    await this.families.delete(familyId);
    await this.revocation.revokeLostAccess(
      members.flatMap((member) =>
        clientIds.map((clientId) => ({ userId: member.userId, clientId })),
      ),
    );
  }
}

@Injectable()
export class AttachClientUseCase {
  constructor(
    private readonly families: FamilyRepository,
    private readonly clients: ClientRepository,
  ) {}

  /** Idempotent. Gives the members access at once, with no webhook: services reconcile within 15 minutes. */
  async execute(familyId: string, clientId: string): Promise<void> {
    await requireFamily(this.families, familyId);
    if (!(await this.clients.findById(clientId))) {
      throw new NotFoundException(`Client ${clientId} not found`);
    }
    await this.families.attachClient(familyId, clientId);
  }
}

@Injectable()
export class DetachClientUseCase {
  constructor(
    private readonly families: FamilyRepository,
    private readonly clients: ClientRepository,
    private readonly revocation: AccessRevocation,
  ) {}

  /** Idempotent: detaching what is not attached changes and sends nothing. */
  async execute(familyId: string, clientId: string): Promise<void> {
    await requireFamily(this.families, familyId);
    if (!(await this.families.findClientIds(familyId)).includes(clientId)) {
      return;
    }
    const members = await this.families.findMembers(familyId);
    await this.families.detachClient(familyId, clientId);
    await this.revocation.revokeLostAccess(
      members.map((member) => ({ userId: member.userId, clientId })),
    );
  }
}

@Injectable()
export class ListClientFamilyAccessUseCase {
  constructor(
    private readonly families: FamilyRepository,
    private readonly clients: ClientRepository,
  ) {}

  async execute(
    clientId: string,
  ): Promise<{ userId: string; familyId: string; role: FamilyRole }[]> {
    if (!(await this.clients.findById(clientId))) {
      throw new NotFoundException(`Client ${clientId} not found`);
    }
    return (await this.families.findMembersAttachedToClient(clientId)).map(
      (member) => ({
        userId: member.userId,
        familyId: member.familyId,
        role: member.role,
      }),
    );
  }
}

@Injectable()
export class AddOrChangeFamilyMemberUseCase {
  constructor(
    private readonly families: FamilyRepository,
    private readonly users: UserRepository,
  ) {}

  /**
   * Adds the user, or changes the role of a member of THIS family (idempotent). No webhook: like
   * an attachment, the access is given at once and services reconcile within 15 minutes. A family
   * dissolved right after the add leaves a membership nobody can use: the next refresh is refused.
   */
  async execute(
    familyId: string,
    userId: string,
    role: AdminAddableRole,
  ): Promise<void> {
    await requireFamily(this.families, familyId);
    const user = await this.users.findById(userId);
    if (!user) {
      throw new NotFoundException(`User ${userId} not found`);
    }
    // An administrator's session, on a device everyone touches, would open the administration.
    if (role === 'screen' && user.isAdmin) {
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        code: 'ADMIN_CANNOT_BE_SCREEN',
        message: 'Un administrateur ne peut pas être un écran.',
      });
    }
    // INSERT first: the unique user id is what keeps two concurrent adds apart.
    const outcome = await this.families.addMember(familyId, userId, role);
    if (outcome === 'added') {
      return;
    }
    if (outcome === 'missing') {
      throw new NotFoundException('Family or user not found');
    }
    const current = await this.families.findMembership(userId);
    if (!current) {
      // Left (or was removed) between the insert and this read: nothing to decide, try again.
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        code: 'MEMBERSHIP_CHANGED',
        message: 'La famille a changé entre-temps, réessaie.',
      });
    }
    if (current.familyId !== familyId) {
      throw alreadyInFamily();
    }
    if (current.role === 'owner') {
      throw ownerImmutable();
    }
    // A screen never gains or loses its role: asking for it again is a no-op, anything else is refused.
    if (role === 'screen' || current.role === 'screen') {
      if (role === 'screen' && current.role === 'screen') {
        return;
      }
      throw screenRoleFixed();
    }
    if (!(await this.families.setRole(familyId, userId, role))) {
      // The UPDATE refused: find out why (the condition lives in the UPDATE, not in the read above).
      const now = await this.families.findMembership(userId);
      if (now?.familyId === familyId && now.role === 'owner') {
        throw ownerImmutable();
      }
      if (now?.familyId === familyId && now.role === 'screen') {
        throw screenRoleFixed();
      }
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        code: 'MEMBERSHIP_CHANGED',
        message: 'La famille a changé entre-temps, réessaie.',
      });
    }
  }
}

@Injectable()
export class AdminRemoveFamilyMemberUseCase {
  constructor(
    private readonly families: FamilyRepository,
    private readonly revocation: AccessRevocation,
    private readonly connectionDisposal: ConnectionDisposal,
  ) {}

  async execute(familyId: string, userId: string): Promise<void> {
    await requireFamily(this.families, familyId);
    await removeFamilyMember(
      this.families,
      this.revocation,
      this.connectionDisposal,
      familyId,
      userId,
    );
  }
}

function alreadyInFamily(): ConflictException {
  return new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    code: 'ALREADY_IN_FAMILY',
    message: 'Cet utilisateur fait déjà partie d’une famille.',
  });
}
