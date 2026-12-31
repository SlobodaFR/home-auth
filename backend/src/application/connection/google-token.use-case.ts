import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ClientConnectionRepository } from '../../domain/connection/client-connection.repository';
import { ConnectionRepository } from '../../domain/connection/connection.repository';
import { MemberConnectionRepository } from '../../domain/connection/member-connection.repository';
import { GoogleOAuth } from '../../domain/connection/google-oauth';
import { ClientRepository } from '../../domain/client/client.repository';
import { FamilyRepository } from '../../domain/family/family.repository';
import { verifySecret } from '../../domain/shared/hash';
import { ClientRateLimiter } from './client-rate-limiter';
import {
  connectionError,
  connectionsDisabled,
  notConnected,
} from './connection-errors';
import { GoogleTokenBroker } from './google-token-broker';

export interface GoogleTokenInput {
  clientId: string;
  clientSecret: string;
  familyId: string;
  /** A member's own account instead of the family's. */
  userId?: string;
}

export interface GoogleTokenResult {
  access_token: string;
  expires_at: string;
  connection_id: string;
  /** Echoed when the request carried one: a caller must never take a family token for a member's. */
  user_id?: string;
}

/**
 * Service-to-service: a Google access token for a family's calendars. Order: credentials (always
 * verified, unknown client included), rate limit, permission, provider enabled, attachment.
 */
@Injectable()
export class GoogleTokenUseCase {
  constructor(
    private readonly clients: ClientRepository,
    private readonly clientConnections: ClientConnectionRepository,
    private readonly families: FamilyRepository,
    private readonly connections: ConnectionRepository,
    private readonly memberConnections: MemberConnectionRepository,
    private readonly google: GoogleOAuth,
    private readonly broker: GoogleTokenBroker,
    private readonly limiter: ClientRateLimiter,
  ) {}

  async execute(input: GoogleTokenInput): Promise<GoogleTokenResult> {
    const client = await this.clients.findById(input.clientId);
    const secretOk = await verifySecret(
      input.clientSecret,
      client?.clientSecretHash ?? null,
    );
    if (!client || !secretOk) {
      throw new UnauthorizedException('Invalid client credentials');
    }
    this.limiter.check(client.id);
    if (
      !(await this.clientConnections.has(client.id, 'google-calendar.events'))
    ) {
      throw connectionError(
        403,
        'CONNECTION_FORBIDDEN',
        'This client may not use Google calendars.',
      );
    }
    if (!this.google.enabled) {
      throw connectionsDisabled();
    }
    // Unknown family, not attached to this client, and not connected all look the same.
    const attached = (
      await this.families.findClientIds(input.familyId)
    ).includes(client.id);
    if (input.userId !== undefined) {
      return this.forMember(input.familyId, input.userId, attached);
    }
    const connection = attached
      ? await this.connections.findByFamily(input.familyId, 'google')
      : null;
    if (!connection) {
      throw notConnected();
    }
    const issued = await this.broker.accessTokenFor(connection);
    return {
      access_token: issued.accessToken,
      expires_at: issued.expiresAt.toISOString(),
      connection_id: connection.id,
    };
  }

  /**
   * A member's own account. The membership is read on EVERY call, before any token held in memory
   * is served: a member removed a second ago gets nothing. Not a member of that family, a family
   * not attached to the client, an unknown user and no connection all answer the same 404.
   */
  private async forMember(
    familyId: string,
    userId: string,
    attached: boolean,
  ): Promise<GoogleTokenResult> {
    const membership = attached
      ? await this.families.findMembership(userId)
      : null;
    // A screen has no personal account: even a row that subsisted is not served.
    const own =
      membership?.familyId === familyId && membership.role !== 'screen'
        ? await this.memberConnections.findByUser(userId, 'google')
        : null;
    if (!own) {
      throw notConnected();
    }
    const issued = await this.broker.accessTokenFor(own);
    return {
      access_token: issued.accessToken,
      expires_at: issued.expiresAt.toISOString(),
      connection_id: own.id,
      user_id: userId,
    };
  }
}
