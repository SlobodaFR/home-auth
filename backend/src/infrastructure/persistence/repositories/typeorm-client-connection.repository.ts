import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  Capability,
  isCapability,
} from '../../../domain/connection/connection';
import { ClientConnectionRepository } from '../../../domain/connection/client-connection.repository';
import { ClientConnectionOrmEntity } from '../entities/client-connection.orm-entity';

@Injectable()
export class TypeOrmClientConnectionRepository extends ClientConnectionRepository {
  constructor(
    @InjectRepository(ClientConnectionOrmEntity)
    private readonly repository: Repository<ClientConnectionOrmEntity>,
  ) {
    super();
  }

  async allow(clientId: string, capability: Capability): Promise<void> {
    await this.repository
      .createQueryBuilder()
      .insert()
      .into(ClientConnectionOrmEntity)
      .values({ clientId, capability })
      .orIgnore()
      .execute();
  }

  async revoke(clientId: string, capability: Capability): Promise<void> {
    await this.repository.delete({ clientId, capability });
  }

  async list(clientId: string): Promise<Capability[]> {
    const rows = await this.repository.find({
      where: { clientId },
      order: { capability: 'ASC' },
    });
    return rows.map((row) => row.capability).filter(isCapability);
  }

  async has(clientId: string, capability: Capability): Promise<boolean> {
    return this.repository.exists({ where: { clientId, capability } });
  }
}
