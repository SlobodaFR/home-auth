import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, LessThan, Not, Repository } from 'typeorm';
import { RefreshToken } from '../../../domain/auth/refresh-token';
import { RefreshTokenRepository } from '../../../domain/auth/refresh-token.repository';
import { RefreshTokenOrmEntity } from '../entities/refresh-token.orm-entity';

@Injectable()
export class TypeOrmRefreshTokenRepository extends RefreshTokenRepository {
  constructor(
    @InjectRepository(RefreshTokenOrmEntity)
    private readonly repository: Repository<RefreshTokenOrmEntity>,
  ) {
    super();
  }

  async save(token: RefreshToken): Promise<void> {
    await this.repository.save({
      id: token.id,
      tokenHash: token.tokenHash,
      userId: token.userId,
      clientId: token.clientId,
      expiresAt: token.expiresAt,
      createdAt: token.createdAt,
      familyId: token.familyId,
      rotatedAt: token.rotatedAt,
      graceUsedAt: token.graceUsedAt,
    });
  }

  async findByTokenHash(tokenHash: string): Promise<RefreshToken | null> {
    const row = await this.repository.findOne({ where: { tokenHash } });
    return row ? this.toDomain(row) : null;
  }

  async findAllForUser(userId: string): Promise<RefreshToken[]> {
    const rows = await this.repository.find({ where: { userId } });
    return rows.map((row) => this.toDomain(row));
  }

  async deleteById(id: string): Promise<void> {
    await this.repository.delete({ id });
  }

  async markRotated(id: string, at: Date): Promise<boolean> {
    // Single conditional UPDATE: SQLite applies it atomically, one caller wins.
    const result = await this.repository.update(
      { id, rotatedAt: IsNull() },
      { rotatedAt: at },
    );
    return result.affected === 1;
  }

  async claimGrace(id: string, at: Date): Promise<boolean> {
    // Single conditional UPDATE, as markRotated: one caller spends the grace.
    const result = await this.repository.update(
      { id, rotatedAt: Not(IsNull()), graceUsedAt: IsNull() },
      { graceUsedAt: at },
    );
    return result.affected === 1;
  }

  async deleteRotatedBefore(date: Date): Promise<number> {
    const result = await this.repository.delete({ rotatedAt: LessThan(date) });
    return result.affected ?? 0;
  }

  async deleteFamily(familyId: string): Promise<number> {
    const result = await this.repository.delete({ familyId });
    return result.affected ?? 0;
  }

  async deleteAllForUser(userId: string): Promise<void> {
    await this.repository.delete({ userId });
  }

  async deleteAllForUserAndClient(
    userId: string,
    clientId: string,
  ): Promise<void> {
    await this.repository.delete({ userId, clientId });
  }

  async deleteExpiredBefore(date: Date): Promise<number> {
    const result = await this.repository.delete({ expiresAt: LessThan(date) });
    return result.affected ?? 0;
  }

  private toDomain(row: RefreshTokenOrmEntity): RefreshToken {
    return RefreshToken.fromPersistence({
      id: row.id,
      tokenHash: row.tokenHash,
      userId: row.userId,
      clientId: row.clientId,
      expiresAt: row.expiresAt,
      createdAt: row.createdAt,
      familyId: row.familyId ?? row.id,
      rotatedAt: row.rotatedAt,
      graceUsedAt: row.graceUsedAt,
    });
  }
}
