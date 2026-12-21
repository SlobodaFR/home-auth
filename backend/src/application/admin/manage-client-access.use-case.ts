import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { RefreshTokenRepository } from '../../domain/auth/refresh-token.repository';
import { WebhookNotifier } from '../../domain/shared/webhook-notifier';
import { ClientRepository } from '../../domain/client/client.repository';
import { ClientAccess } from '../../domain/client-access/client-access';
import { ClientAccessRepository } from '../../domain/client-access/client-access.repository';
import { UserRepository } from '../../domain/user/user.repository';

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

/** Event carried by the logout webhook when a member loses access to one client. */
export const ACCESS_REVOKED_EVENT = 'access_revoked';

@Injectable()
export class RevokeClientAccessUseCase {
  private readonly logger = new Logger(RevokeClientAccessUseCase.name);

  constructor(
    private readonly clientRepository: ClientRepository,
    private readonly clientAccessRepository: ClientAccessRepository,
    private readonly refreshTokenRepository: RefreshTokenRepository,
    private readonly webhookNotifier: WebhookNotifier,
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
    await this.refreshTokenRepository.deleteAllForUserAndClient(
      userId,
      clientId,
    );
    await this.clientAccessRepository.revoke(userId, clientId);

    if (!client.logoutWebhookUrl) {
      return;
    }
    // Never block the admin action on the client app: no await, failures only logged.
    let delivery: Promise<void>;
    try {
      delivery = this.webhookNotifier.notify(
        client.logoutWebhookUrl,
        { userId, event: ACCESS_REVOKED_EVENT },
        client.activeWebhookSecrets(new Date()),
      );
    } catch (error: unknown) {
      delivery = Promise.reject(
        error instanceof Error ? error : new Error('unknown error'),
      );
    }
    delivery.catch((error: unknown) => {
      this.logger.warn(
        `Access-revoked webhook for client ${client.id} failed: ${String(error)}`,
      );
    });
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
