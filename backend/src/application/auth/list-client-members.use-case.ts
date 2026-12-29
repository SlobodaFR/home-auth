import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ClientRepository } from '../../domain/client/client.repository';
import { verifySecret } from '../../domain/shared/hash';
import {
  ClientMembersSnapshot,
  EffectiveClientAccess,
} from '../access/effective-client-access';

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
    private readonly clientAccess: EffectiveClientAccess,
  ) {}

  async execute(input: ListClientMembersInput): Promise<ClientMembersSnapshot> {
    const client = await this.clientRepository.findById(input.clientId);
    // Always verify, even for an unknown client, so timing does not reveal existing client ids.
    const secretOk = await verifySecret(
      input.clientSecret,
      client?.clientSecretHash ?? null,
    );
    if (!client || !secretOk) {
      throw new UnauthorizedException('Invalid client credentials');
    }
    return this.clientAccess.listMembers(client.id);
  }
}
