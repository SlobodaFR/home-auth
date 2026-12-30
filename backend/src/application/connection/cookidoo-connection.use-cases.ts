import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Connection } from '../../domain/connection/connection';
import { ConnectionRepository } from '../../domain/connection/connection.repository';
import {
  CookidooConnector,
  CookidooInvalidCredentials,
} from '../../domain/connection/cookidoo-connector';
import { SecretBox } from '../../domain/connection/secret-box';
import { FamilyRepository } from '../../domain/family/family.repository';
import { requireMembership } from '../family/family-guard';
import { CookidooBroker } from './cookidoo-broker';
import {
  connectionError,
  connectionsDisabled,
  providerUnavailable,
} from './connection-errors';
import { sealCookidooSecret } from './cookidoo-secret';
import { QueueFull } from './keyed-queue';

const REFUSED_WINDOW_MS = 60 * 60 * 1000;
const MAX_REFUSED = 5;

/**
 * Refused passwords per family and hour, in memory. Cookidoo would lock an account that is tried
 * too often; a connector or Cookidoo failure is not a refusal and never counts.
 */
@Injectable()
export class CookidooLinkLimiter {
  private readonly refused = new Map<string, number[]>();

  /** 429 when this family already had its refused tries for the hour. */
  check(familyId: string): void {
    if (this.recent(familyId).length >= MAX_REFUSED) {
      throw connectionError(429, 'RATE_LIMITED', 'Too many attempts.');
    }
  }

  recordRefused(familyId: string): void {
    this.refused.set(familyId, [...this.recent(familyId), Date.now()]);
  }

  private recent(familyId: string): number[] {
    const recent = (this.refused.get(familyId) ?? []).filter(
      (at) => Date.now() - at < REFUSED_WINDOW_MS,
    );
    if (recent.length === 0) {
      this.refused.delete(familyId);
    }
    return recent;
  }
}

const invalidCredentials = () =>
  connectionError(
    422,
    'INVALID_CREDENTIALS',
    'Cookidoo refused these credentials.',
  );

@Injectable()
export class LinkCookidooUseCase {
  private readonly logger = new Logger(LinkCookidooUseCase.name);

  constructor(
    private readonly families: FamilyRepository,
    private readonly connections: ConnectionRepository,
    private readonly connector: CookidooConnector,
    private readonly secretBox: SecretBox,
    private readonly broker: CookidooBroker,
    private readonly limiter: CookidooLinkLimiter,
  ) {}

  /**
   * Owner or adult. Nothing is stored until Cookidoo has accepted the login: a failure keeps the
   * previous connection. The password is only ever sealed in the secret; it is in no log, no
   * error and no response.
   */
  async execute(
    userId: string,
    credentials: { email: string; password: string },
  ): Promise<void> {
    if (!this.connector.enabled) {
      throw connectionsDisabled();
    }
    const membership = await requireMembership(
      this.families,
      userId,
      'owner',
      'adult',
    );
    const familyId = membership.familyId;
    this.limiter.check(familyId);
    try {
      await this.broker.withLoginLock(familyId, async () => {
        // The lock may have been waited for: the refused-tries budget can have been used up since.
        this.limiter.check(familyId);
        const session = await this.login(familyId, credentials);
        // A login takes seconds: the caller may have lost their rights meanwhile.
        await requireMembership(this.families, userId, 'owner', 'adult');
        const previous = await this.connections.findByFamily(
          familyId,
          'cookidoo',
        );
        const id = randomUUID();
        await this.connections.replace(
          Connection.create({
            id,
            familyId,
            provider: 'cookidoo',
            status: 'connected',
            encryptedSecret: sealCookidooSecret(this.secretBox, id, {
              email: credentials.email,
              password: credentials.password,
              ...session,
            }),
            createdAt: new Date(),
          }),
        );
        if (previous) {
          this.broker.forget(previous.id);
        }
      });
    } catch (error) {
      throw error instanceof QueueFull ? providerUnavailable() : error;
    }
  }

  private async login(
    familyId: string,
    credentials: { email: string; password: string },
  ) {
    try {
      return await this.connector.login(
        credentials.email,
        credentials.password,
      );
    } catch (error) {
      if (error instanceof CookidooInvalidCredentials) {
        this.limiter.recordRefused(familyId);
        throw invalidCredentials();
      }
      this.logger.warn('Cookidoo login failed (provider unavailable)');
      throw providerUnavailable();
    }
  }
}

@Injectable()
export class UnlinkCookidooUseCase {
  constructor(
    private readonly families: FamilyRepository,
    private readonly connections: ConnectionRepository,
    private readonly connector: CookidooConnector,
    private readonly broker: CookidooBroker,
  ) {}

  /** Deletes the session and the password. There is nothing to revoke at Cookidoo. Idempotent. */
  async execute(userId: string): Promise<void> {
    if (!this.connector.enabled) {
      throw connectionsDisabled();
    }
    const membership = await requireMembership(
      this.families,
      userId,
      'owner',
      'adult',
    );
    const connection = await this.connections.findByFamily(
      membership.familyId,
      'cookidoo',
    );
    if (!connection) {
      return;
    }
    await this.connections.delete(connection.id);
    this.broker.forget(connection.id);
  }
}
