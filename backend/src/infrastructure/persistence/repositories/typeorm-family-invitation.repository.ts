import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThanOrEqual, Repository } from 'typeorm';
import {
  FamilyInvitation,
  INVITATION_SEND_WINDOW_MS,
} from '../../../domain/family/family-invitation';
import {
  AcceptOutcome,
  FamilyInvitationRepository,
} from '../../../domain/family/family-invitation.repository';
import { FamilyInvitationOrmEntity } from '../entities/family-invitation.orm-entity';
import { FamilyMemberOrmEntity } from '../entities/family-member.orm-entity';
import { isForeignKeyViolation, isUniqueViolation } from './sqlite-errors';

/** Thrown inside the accept transaction to roll it back without a database error. */
class NotClaimed extends Error {}

@Injectable()
export class TypeOrmFamilyInvitationRepository extends FamilyInvitationRepository {
  constructor(
    @InjectRepository(FamilyInvitationOrmEntity)
    private readonly repository: Repository<FamilyInvitationOrmEntity>,
  ) {
    super();
  }

  async replacePending(invitation: FamilyInvitation): Promise<void> {
    await this.repository.manager.transaction(async (manager) => {
      await manager.update(
        FamilyInvitationOrmEntity,
        {
          familyId: invitation.familyId,
          email: invitation.email,
          status: 'pending',
        },
        { status: 'cancelled' },
      );
      await manager.insert(FamilyInvitationOrmEntity, toRow(invitation));
    });
  }

  async findById(id: string): Promise<FamilyInvitation | null> {
    const row = await this.repository.findOne({ where: { id } });
    return row ? toDomain(row) : null;
  }

  async findPendingByFamily(
    familyId: string,
    now: Date,
  ): Promise<FamilyInvitation[]> {
    const rows = await this.repository.find({
      where: { familyId, status: 'pending', expiresAt: MoreThanOrEqual(now) },
      order: { createdAt: 'DESC', id: 'ASC' },
    });
    return rows.map(toDomain);
  }

  async findPendingByEmail(
    email: string,
    now: Date,
  ): Promise<FamilyInvitation[]> {
    const rows = await this.repository.find({
      where: { email, status: 'pending', expiresAt: MoreThanOrEqual(now) },
      order: { createdAt: 'DESC', id: 'ASC' },
    });
    return rows.map(toDomain);
  }

  async countCreatedSince(familyId: string, since: Date): Promise<number> {
    return this.repository.count({
      where: { familyId, createdAt: MoreThanOrEqual(since) },
    });
  }

  async cancel(id: string, familyId: string): Promise<boolean> {
    // Single conditional UPDATE: SQLite applies it atomically, one caller wins.
    const result = await this.repository.update(
      { id, familyId, status: 'pending' },
      { status: 'cancelled' },
    );
    return result.affected === 1;
  }

  async decline(id: string, now: Date): Promise<boolean> {
    const result = await this.repository.update(
      { id, status: 'pending', expiresAt: MoreThanOrEqual(now) },
      { status: 'declined' },
    );
    return result.affected === 1;
  }

  async accept(
    invitation: FamilyInvitation,
    userId: string,
    now: Date,
  ): Promise<AcceptOutcome> {
    try {
      await this.repository.manager.transaction(async (manager) => {
        // The membership first: a user already in a family fails here, claiming nothing.
        await manager.insert(FamilyMemberOrmEntity, {
          userId,
          familyId: invitation.familyId,
          role: invitation.role,
        });
        // The claim decides between two simultaneous clicks: only one UPDATE changes the row.
        const claimed = await manager.update(
          FamilyInvitationOrmEntity,
          {
            id: invitation.id,
            status: 'pending',
            expiresAt: MoreThanOrEqual(now),
          },
          { status: 'accepted' },
        );
        if (claimed.affected !== 1) {
          throw new NotClaimed();
        }
      });
      return 'accepted';
    } catch (error: unknown) {
      if (error instanceof NotClaimed) {
        return 'unavailable';
      }
      if (isUniqueViolation(error)) {
        return 'already_member';
      }
      // The family was dissolved meanwhile.
      if (isForeignKeyViolation(error)) {
        return 'unavailable';
      }
      throw error;
    }
  }

  async purge(now: Date): Promise<number> {
    const result = await this.repository
      .createQueryBuilder()
      .delete()
      .from(FamilyInvitationOrmEntity)
      .where(
        'created_at < :cutoff AND (status != :pending OR expires_at < :now)',
        {
          cutoff: new Date(now.getTime() - INVITATION_SEND_WINDOW_MS),
          pending: 'pending',
          now,
        },
      )
      .execute();
    return result.affected ?? 0;
  }
}

function toRow(invitation: FamilyInvitation): FamilyInvitationOrmEntity {
  return Object.assign(new FamilyInvitationOrmEntity(), invitation.toProps());
}

function toDomain(row: FamilyInvitationOrmEntity): FamilyInvitation {
  return FamilyInvitation.fromPersistence({
    id: row.id,
    familyId: row.familyId,
    email: row.email,
    name: row.name,
    role: row.role as 'adult' | 'child',
    invitedByUserId: row.invitedByUserId,
    status: row.status as 'pending',
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
  });
}
