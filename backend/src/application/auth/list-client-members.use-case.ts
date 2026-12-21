import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ClientRepository } from '../../domain/client/client.repository';
import { ClientAccessRepository } from '../../domain/client-access/client-access.repository';
import { verifySecret } from '../../domain/shared/hash';

export interface ListClientMembersInput {
  clientId: string;
  clientSecret: string;
}

/**
 * Service-to-service snapshot of the users who currently have access to the calling client (and
 * only that one). Same client-credential check as /token and /users/lookup. Lets a service
 * reconcile its local state when an access_revoked webhook was lost. No pagination: domestic scale.
 */
@Injectable()
export class ListClientMembersUseCase {
  constructor(
    private readonly clientRepository: ClientRepository,
    private readonly clientAccessRepository: ClientAccessRepository,
  ) {}

  async execute(input: ListClientMembersInput): Promise<string[]> {
    const client = await this.clientRepository.findById(input.clientId);
    // Always verify, even for an unknown client, so timing does not reveal existing client ids.
    const secretOk = await verifySecret(
      input.clientSecret,
      client?.clientSecretHash ?? null,
    );
    if (!client || !secretOk) {
      throw new UnauthorizedException('Invalid client credentials');
    }
    const entries = await this.clientAccessRepository.findByClientId(client.id);
    return entries.map((entry) => entry.userId);
  }
}
