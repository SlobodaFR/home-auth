import { randomUUID } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ClientRepository } from '../../domain/client/client.repository';
import { Family } from '../../domain/family/family';
import { FamilyRole } from '../../domain/family/family-role';
import { FamilyRepository } from '../../domain/family/family.repository';
import { UserRepository } from '../../domain/user/user.repository';
import { ConnectionDisposal } from '../connection/connection-disposal';
import { AccessRevocation } from '../access/access-revocation';

export interface AdminFamilyView {
  id: string;
  name: string;
  ownerUserId: string;
  memberCount: number;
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
        memberCount: own.length,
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
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        code: 'ALREADY_IN_FAMILY',
        message: 'Cet utilisateur fait déjà partie d’une famille.',
      });
    }
    return {
      id: family.id,
      name: family.name,
      ownerUserId: input.ownerUserId,
      memberCount: 1,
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
   * that is down never blocks the dissolution). Members, invitations, attachments and connections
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
