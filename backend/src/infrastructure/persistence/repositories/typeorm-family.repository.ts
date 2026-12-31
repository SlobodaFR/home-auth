import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Family } from '../../../domain/family/family';
import { FamilyMember } from '../../../domain/family/family-member';
import {
  AdminAddableRole,
  AssignableRole,
  FamilyRole,
} from '../../../domain/family/family-role';
import {
  ClientAttachment,
  FamilyRepository,
} from '../../../domain/family/family.repository';
import { ClientFamilyOrmEntity } from '../entities/client-family.orm-entity';
import { FamilyMemberOrmEntity } from '../entities/family-member.orm-entity';
import { FamilyOrmEntity } from '../entities/family.orm-entity';
import { isForeignKeyViolation, isUniqueViolation } from './sqlite-errors';

@Injectable()
export class TypeOrmFamilyRepository extends FamilyRepository {
  constructor(
    @InjectRepository(FamilyOrmEntity)
    private readonly families: Repository<FamilyOrmEntity>,
    @InjectRepository(FamilyMemberOrmEntity)
    private readonly members: Repository<FamilyMemberOrmEntity>,
    @InjectRepository(ClientFamilyOrmEntity)
    private readonly attachments: Repository<ClientFamilyOrmEntity>,
  ) {
    super();
  }

  async createWithOwner(family: Family, ownerUserId: string): Promise<boolean> {
    try {
      await this.families.manager.transaction(async (manager) => {
        await manager.insert(FamilyOrmEntity, {
          id: family.id,
          name: family.name,
        });
        await manager.insert(FamilyMemberOrmEntity, {
          userId: ownerUserId,
          familyId: family.id,
          role: 'owner',
        });
      });
      return true;
    } catch (error: unknown) {
      // The unique user id: the owner joined a family meanwhile. Rolled back, nothing is left.
      if (isUniqueViolation(error)) {
        return false;
      }
      throw error;
    }
  }

  async findById(id: string): Promise<Family | null> {
    const row = await this.families.findOne({ where: { id } });
    return row ? Family.create({ id: row.id, name: row.name }) : null;
  }

  async findAll(): Promise<Family[]> {
    const rows = await this.families.find({
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    return rows.map((row) => Family.create({ id: row.id, name: row.name }));
  }

  async save(family: Family): Promise<void> {
    await this.families.update({ id: family.id }, { name: family.name });
  }

  async delete(id: string): Promise<void> {
    // Members and attachments follow through ON DELETE CASCADE.
    await this.families.delete({ id });
  }

  async findMembership(userId: string): Promise<FamilyMember | null> {
    const row = await this.members.findOne({ where: { userId } });
    return row ? toMember(row) : null;
  }

  async findMembers(familyId: string): Promise<FamilyMember[]> {
    const rows = await this.members.find({
      where: { familyId },
      order: { userId: 'ASC' },
    });
    return rows.map(toMember);
  }

  async findAllMembers(): Promise<FamilyMember[]> {
    return (await this.members.find({ order: { userId: 'ASC' } })).map(
      toMember,
    );
  }

  async addMember(
    familyId: string,
    userId: string,
    role: AdminAddableRole,
  ): Promise<'added' | 'taken' | 'missing'> {
    try {
      await this.members.insert({ userId, familyId, role });
      return 'added';
    } catch (error: unknown) {
      // The unique user id: already in a family. The foreign keys: the family was dissolved or
      // the user deleted meanwhile.
      if (isUniqueViolation(error)) {
        return 'taken';
      }
      if (isForeignKeyViolation(error)) {
        return 'missing';
      }
      throw error;
    }
  }

  async setRole(
    familyId: string,
    userId: string,
    role: AssignableRole,
  ): Promise<boolean> {
    const result = await this.members
      .createQueryBuilder()
      .update(FamilyMemberOrmEntity)
      .set({ role })
      .where(
        "family_id = :familyId AND user_id = :userId AND role NOT IN ('owner', 'screen')",
        { familyId, userId },
      )
      .execute();
    return result.affected === 1;
  }

  async removeMember(familyId: string, userId: string): Promise<boolean> {
    const result = await this.members
      .createQueryBuilder()
      .delete()
      .from(FamilyMemberOrmEntity)
      .where('family_id = :familyId AND user_id = :userId AND role != :owner', {
        familyId,
        userId,
        owner: 'owner',
      })
      .execute();
    return result.affected === 1;
  }

  async attachClient(familyId: string, clientId: string): Promise<void> {
    await this.attachments
      .createQueryBuilder()
      .insert()
      .into(ClientFamilyOrmEntity)
      .values({ familyId, clientId })
      .orIgnore()
      .execute();
  }

  async detachClient(familyId: string, clientId: string): Promise<void> {
    await this.attachments.delete({ familyId, clientId });
  }

  async findClientIds(familyId: string): Promise<string[]> {
    const rows = await this.attachments.find({
      where: { familyId },
      order: { clientId: 'ASC' },
    });
    return rows.map((row) => row.clientId);
  }

  async findAllAttachments(): Promise<ClientAttachment[]> {
    const rows = await this.attachments.find({
      order: { familyId: 'ASC', clientId: 'ASC' },
    });
    return rows.map((row) => ({
      familyId: row.familyId,
      clientId: row.clientId,
    }));
  }

  async findAttachedFamilyIds(clientId: string): Promise<string[]> {
    const rows = await this.attachments.find({
      where: { clientId },
      order: { familyId: 'ASC' },
    });
    return rows.map((row) => row.familyId);
  }

  async findMembersAttachedToClient(clientId: string): Promise<FamilyMember[]> {
    const rows = await this.members
      .createQueryBuilder('member')
      .innerJoin(
        ClientFamilyOrmEntity,
        'attachment',
        'attachment.familyId = member.familyId',
      )
      .where('attachment.clientId = :clientId', { clientId })
      .orderBy('member.familyId', 'ASC')
      .addOrderBy('member.userId', 'ASC')
      .getMany();
    return rows.map(toMember);
  }

  async findAttachedMembership(
    userId: string,
    clientId: string,
  ): Promise<FamilyMember | null> {
    const row = await this.members
      .createQueryBuilder('member')
      .innerJoin(
        ClientFamilyOrmEntity,
        'attachment',
        'attachment.familyId = member.familyId',
      )
      .where('member.userId = :userId AND attachment.clientId = :clientId', {
        userId,
        clientId,
      })
      .getOne();
    return row ? toMember(row) : null;
  }
}

function toMember(row: FamilyMemberOrmEntity): FamilyMember {
  return FamilyMember.create({
    familyId: row.familyId,
    userId: row.userId,
    role: row.role as FamilyRole,
  });
}
