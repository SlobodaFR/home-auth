import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { RefreshTokenRepository } from '../../domain/auth/refresh-token.repository';
import { WebhookNotifier } from '../../domain/shared/webhook-notifier';
import { ClientRepository } from '../../domain/client/client.repository';
import { ClientAccess } from '../../domain/client-access/client-access';
import { ClientAccessRepository } from '../../domain/client-access/client-access.repository';
import { FamilyRepository } from '../../domain/family/family.repository';
import { UserRepository } from '../../domain/user/user.repository';
import {
  ACCESS_REVOKED_EVENT,
  notifyAccessRevoked,
} from '../access/access-revoked-webhook';

@Injectable()
export class GrantClientAccessUseCase {
  constructor(
    private readonly clientRepository: ClientRepository,
    private readonly userRepository: UserRepository,
    private readonly clientAccessRepository: ClientAccessRepository,
  ) {}

  async execute(clientId: string, userId: string): Promise<void> {
    if (!(await this.clientRepository.findById(clientId))) {
      throw new NotFoundException(`Client ${clientId} not found`);
    }
    if (!(await this.userRepository.findById(userId))) {
      throw new NotFoundException(`User ${userId} not found`);
    }
    await this.clientAccessRepository.grant(
      ClientAccess.create({ userId, clientId }),
    );
  }
}

export { ACCESS_REVOKED_EVENT };

@Injectable()
export class RevokeClientAccessUseCase {
  private readonly logger = new Logger(RevokeClientAccessUseCase.name);

  constructor(
    private readonly clientRepository: ClientRepository,
    private readonly clientAccessRepository: ClientAccessRepository,
    private readonly refreshTokenRepository: RefreshTokenRepository,
    private readonly webhookNotifier: WebhookNotifier,
    private readonly familyRepository: FamilyRepository,
  ) {}

  /**
   * Idempotent, and replayable by an admin when the webhook was lost: the webhook is sent even if
   * the grant did not exist. Order matters: refresh tokens first, so a refresh cannot win the race
   * against the grant removal, then the grant, then the best-effort notification of THIS client only.
   */
  async execute(clientId: string, userId: string): Promise<void> {
    const client = await this.clientRepository.findById(clientId);
    if (!client) {
      throw new NotFoundException(`Client ${clientId} not found`);
    }
    // The access of a family member comes from the family: cutting the explicit grant would not
    // cut anything, so refuse (even if a grant exists too) and change nothing.
    if (await this.familyRepository.findAttachedMembership(userId, clientId)) {
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        code: 'ACCESS_FROM_FAMILY',
        message:
          "Cet utilisateur a accès par sa famille : retirez-le de la famille ou détachez l'application de la famille.",
      });
    }
    await this.refreshTokenRepository.deleteAllForUserAndClient(
      userId,
      clientId,
    );
    await this.clientAccessRepository.revoke(userId, clientId);
    // Never block the admin action on the client app: no await, failures only logged.
    notifyAccessRevoked(this.webhookNotifier, this.logger, client, userId);
  }
}

@Injectable()
export class ListClientAccessUseCase {
  constructor(
    private readonly clientRepository: ClientRepository,
    private readonly clientAccessRepository: ClientAccessRepository,
  ) {}

  async execute(clientId: string): Promise<string[]> {
    if (!(await this.clientRepository.findById(clientId))) {
      throw new NotFoundException(`Client ${clientId} not found`);
    }
    const entries = await this.clientAccessRepository.findByClientId(clientId);
    return entries.map((entry) => entry.userId);
  }
}
