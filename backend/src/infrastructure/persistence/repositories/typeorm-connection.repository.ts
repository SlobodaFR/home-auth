import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Not, Repository } from 'typeorm';
import {
  Connection,
  ConnectionProvider,
  ConnectionStatus,
} from '../../../domain/connection/connection';
import { ConnectionRepository } from '../../../domain/connection/connection.repository';
import { ConnectionOrmEntity } from '../entities/connection.orm-entity';

@Injectable()
export class TypeOrmConnectionRepository extends ConnectionRepository {
  constructor(
    @InjectRepository(ConnectionOrmEntity)
    private readonly repository: Repository<ConnectionOrmEntity>,
  ) {
    super();
  }

  async findByFamily(
    familyId: string,
    provider: ConnectionProvider,
  ): Promise<Connection | null> {
    const row = await this.repository.findOne({
      where: { familyId, provider },
    });
    return row ? toDomain(row) : null;
  }

  async findById(id: string): Promise<Connection | null> {
    const row = await this.repository.findOne({ where: { id } });
    return row ? toDomain(row) : null;
  }

  async findAllByFamily(
    familyId: string,
    provider: ConnectionProvider,
  ): Promise<Connection[]> {
    return (await this.repository.find({ where: { familyId, provider } })).map(
      toDomain,
    );
  }

  async replace(connection: Connection): Promise<void> {
    await this.repository.manager.transaction(async (manager) => {
      await manager.delete(ConnectionOrmEntity, {
        familyId: connection.familyId,
        provider: connection.provider,
      });
      await manager.insert(ConnectionOrmEntity, {
        id: connection.id,
        familyId: connection.familyId,
        provider: connection.provider,
        status: connection.status,
        encryptedSecret: connection.encryptedSecret,
        createdAt: connection.createdAt,
      });
    });
  }

  async markExpired(id: string, encryptedSecret?: string): Promise<boolean> {
    const result = await this.repository.update(
      { id, status: 'connected' },
      encryptedSecret === undefined
        ? { status: 'expired' }
        : { status: 'expired', encryptedSecret },
    );
    return result.affected === 1;
  }

  async updateSecret(id: string, encryptedSecret: string): Promise<boolean> {
    const result = await this.repository.update(
      { id, status: 'connected' },
      { encryptedSecret },
    );
    return result.affected === 1;
  }

  async delete(id: string): Promise<void> {
    await this.repository.delete({ id });
  }

  countExcept(
    ids: readonly string[],
    provider: ConnectionProvider,
  ): Promise<number> {
    return this.repository.count({
      where:
        ids.length === 0 ? { provider } : { provider, id: Not(In([...ids])) },
    });
  }
}

function toDomain(row: ConnectionOrmEntity): Connection {
  return Connection.create({
    id: row.id,
    familyId: row.familyId,
    provider: row.provider as ConnectionProvider,
    status: row.status as ConnectionStatus,
    encryptedSecret: row.encryptedSecret,
    createdAt: row.createdAt,
  });
}
