import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Not, Repository } from 'typeorm';
import {
  ConnectionProvider,
  ConnectionStatus,
} from '../../../domain/connection/connection';
import { MemberConnection } from '../../../domain/connection/member-connection';
import { MemberConnectionRepository } from '../../../domain/connection/member-connection.repository';
import { FamilyMemberOrmEntity } from '../entities/family-member.orm-entity';
import { MemberConnectionOrmEntity } from '../entities/member-connection.orm-entity';
import { isForeignKeyViolation } from './sqlite-errors';

@Injectable()
export class TypeOrmMemberConnectionRepository extends MemberConnectionRepository {
  constructor(
    @InjectRepository(MemberConnectionOrmEntity)
    private readonly repository: Repository<MemberConnectionOrmEntity>,
  ) {
    super();
  }

  async findByUser(
    userId: string,
    provider: ConnectionProvider,
  ): Promise<MemberConnection | null> {
    const row = await this.repository.findOne({
      where: { userId, provider },
    });
    return row ? toDomain(row) : null;
  }

  async findById(id: string): Promise<MemberConnection | null> {
    const row = await this.repository.findOne({ where: { id } });
    return row ? toDomain(row) : null;
  }

  async replace(connection: MemberConnection): Promise<boolean> {
    try {
      return await this.repository.manager.transaction(async (manager) => {
        // The role is read inside the transaction: a member turned screen (or gone) writes nothing.
        const member = await manager.findOne(FamilyMemberOrmEntity, {
          where: { userId: connection.userId },
        });
        if (!member || member.role === 'screen') {
          return false;
        }
        await manager.delete(MemberConnectionOrmEntity, {
          userId: connection.userId,
          provider: connection.provider,
        });
        await manager.insert(MemberConnectionOrmEntity, {
          id: connection.id,
          userId: connection.userId,
          provider: connection.provider,
          status: connection.status,
          encryptedSecret: connection.encryptedSecret,
          createdAt: connection.createdAt,
        });
        return true;
      });
    } catch (error: unknown) {
      // The member was removed meanwhile: rolled back, nothing is left.
      if (isForeignKeyViolation(error)) {
        return false;
      }
      throw error;
    }
  }

  async markExpired(id: string): Promise<boolean> {
    const result = await this.repository.update(
      { id, status: 'connected' },
      { status: 'expired' },
    );
    return result.affected === 1;
  }

  async delete(id: string): Promise<void> {
    await this.repository.delete({ id });
  }

  countExcept(ids: readonly string[]): Promise<number> {
    return ids.length === 0
      ? this.repository.count()
      : this.repository.count({ where: { id: Not(In([...ids])) } });
  }
}

function toDomain(row: MemberConnectionOrmEntity): MemberConnection {
  return MemberConnection.create({
    id: row.id,
    userId: row.userId,
    provider: row.provider as ConnectionProvider,
    status: row.status as ConnectionStatus,
    encryptedSecret: row.encryptedSecret,
    createdAt: row.createdAt,
  });
}
