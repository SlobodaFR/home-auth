import { Injectable, Logger } from '@nestjs/common';
import { RefreshTokenRepository } from '../../domain/auth/refresh-token.repository';
import { ClientRepository } from '../../domain/client/client.repository';
import { WebhookNotifier } from '../../domain/shared/webhook-notifier';
import { notifyAccessRevoked } from './access-revoked-webhook';
import { EffectiveClientAccess } from './effective-client-access';

export interface AccessPair {
  userId: string;
  clientId: string;
}

/**
 * Cuts off the users who lost a family-derived access. The caller removes the membership or the
 * attachment FIRST, so a concurrent refresh finds no access; only then, for every pair left
 * without any access (explicit grant included), the client's refresh tokens go, and last the
 * `access_revoked` webhook of that client.
 */
@Injectable()
export class AccessRevocation {
  private readonly logger = new Logger(AccessRevocation.name);

  constructor(
    private readonly clientRepository: ClientRepository,
    private readonly refreshTokenRepository: RefreshTokenRepository,
    private readonly webhookNotifier: WebhookNotifier,
    private readonly clientAccess: EffectiveClientAccess,
  ) {}

  async revokeLostAccess(pairs: readonly AccessPair[]): Promise<void> {
    for (const { userId, clientId } of pairs) {
      if (await this.clientAccess.hasAccess(userId, clientId)) {
        continue;
      }
      const client = await this.clientRepository.findById(clientId);
      if (!client) {
        continue;
      }
      await this.refreshTokenRepository.deleteAllForUserAndClient(
        userId,
        clientId,
      );
      notifyAccessRevoked(this.webhookNotifier, this.logger, client, userId);
    }
  }
}
