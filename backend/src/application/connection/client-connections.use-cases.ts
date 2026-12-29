import { Injectable, NotFoundException } from '@nestjs/common';
import { ClientRepository } from '../../domain/client/client.repository';
import { ClientConnectionRepository } from '../../domain/connection/client-connection.repository';
import { Capability } from '../../domain/connection/connection';

async function requireClient(
  clients: ClientRepository,
  id: string,
): Promise<void> {
  if (!(await clients.findById(id))) {
    throw new NotFoundException(`Client ${id} not found`);
  }
}

@Injectable()
export class ListClientConnectionsUseCase {
  constructor(
    private readonly clients: ClientRepository,
    private readonly permissions: ClientConnectionRepository,
  ) {}

  async execute(clientId: string): Promise<Capability[]> {
    await requireClient(this.clients, clientId);
    return this.permissions.list(clientId);
  }
}

@Injectable()
export class AllowClientConnectionUseCase {
  constructor(
    private readonly clients: ClientRepository,
    private readonly permissions: ClientConnectionRepository,
  ) {}

  /** Idempotent. */
  async execute(clientId: string, capability: Capability): Promise<void> {
    await requireClient(this.clients, clientId);
    await this.permissions.allow(clientId, capability);
  }
}

@Injectable()
export class RevokeClientConnectionUseCase {
  constructor(
    private readonly clients: ClientRepository,
    private readonly permissions: ClientConnectionRepository,
  ) {}

  /** Idempotent. */
  async execute(clientId: string, capability: Capability): Promise<void> {
    await requireClient(this.clients, clientId);
    await this.permissions.revoke(clientId, capability);
  }
}
