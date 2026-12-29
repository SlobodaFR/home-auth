import { Injectable, Logger } from '@nestjs/common';
import { Connection } from '../../domain/connection/connection';
import { ConnectionRepository } from '../../domain/connection/connection.repository';
import {
  GoogleOAuth,
  ProviderGrantRevoked,
} from '../../domain/connection/google-oauth';
import { SecretBox } from '../../domain/connection/secret-box';
import {
  connectionExpired,
  notConnected,
  providerUnavailable,
} from './connection-errors';

/** An access token is served from memory until this long before its end. */
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

export interface IssuedAccessToken {
  accessToken: string;
  expiresAt: Date;
}

/** What a sealed refresh token is bound to: the connection and the provider. */
export const secretAad = (connectionId: string) => `${connectionId}:google`;

/**
 * Hands out Google access tokens for a connection: memory first, otherwise ONE refresh at a time
 * per connection id. A refresh that started before the connection was deleted or replaced finds
 * its row gone or changed when it comes back, and then writes nothing (no cache entry, no status
 * change) and returns nothing: a token is only ever served under the id it was obtained for, and
 * only while that id is still the family's connection.
 */
@Injectable()
export class GoogleTokenBroker {
  private readonly logger = new Logger(GoogleTokenBroker.name);
  private readonly cache = new Map<string, IssuedAccessToken>();
  private readonly inFlight = new Map<string, Promise<IssuedAccessToken>>();

  constructor(
    private readonly connections: ConnectionRepository,
    private readonly google: GoogleOAuth,
    private readonly secretBox: SecretBox,
  ) {}

  async accessTokenFor(connection: Connection): Promise<IssuedAccessToken> {
    if (connection.status === 'expired') {
      throw connectionExpired();
    }
    const cached = this.cache.get(connection.id);
    if (cached && cached.expiresAt.getTime() - Date.now() > REFRESH_MARGIN_MS) {
      return cached;
    }
    let pending = this.inFlight.get(connection.id);
    if (!pending) {
      pending = this.refresh(connection).finally(() => {
        this.inFlight.delete(connection.id);
      });
      this.inFlight.set(connection.id, pending);
    }
    return pending;
  }

  /** Forgets what is held for a connection that is gone (unlinked, replaced, dissolved). */
  evict(connectionId: string): void {
    this.cache.delete(connectionId);
  }

  private async refresh(connection: Connection): Promise<IssuedAccessToken> {
    let refreshToken: string;
    try {
      refreshToken = this.secretBox.decrypt(
        connection.encryptedSecret,
        secretAad(connection.id),
      );
    } catch {
      // Wrong key or damaged value: an operator problem, not the provider's.
      this.logger.error('Cannot decrypt a connection secret');
      throw providerUnavailable();
    }
    let issued: IssuedAccessToken;
    try {
      const tokens = await this.google.refresh(refreshToken);
      issued = {
        accessToken: tokens.accessToken,
        expiresAt: new Date(Date.now() + tokens.expiresInSeconds * 1000),
      };
    } catch (error: unknown) {
      if (error instanceof ProviderGrantRevoked) {
        // Conditional on the id: a replaced or deleted connection is left alone.
        await this.connections.markExpired(connection.id);
        this.evict(connection.id);
        if (await this.connections.findById(connection.id)) {
          throw connectionExpired();
        }
        throw await this.goneError(connection);
      }
      throw providerUnavailable();
    }
    const current = await this.connections.findById(connection.id);
    if (!current) {
      throw await this.goneError(connection);
    }
    if (current.status === 'expired') {
      throw connectionExpired();
    }
    this.cache.set(connection.id, issued);
    return issued;
  }

  /**
   * The connection this call started with no longer exists. With a newer one for the family the
   * account is still connected: 502 so callers keep their last copy and pick the new connection
   * up on their next call. Otherwise it is really gone: 404.
   */
  private async goneError(gone: Connection) {
    const newer = await this.connections.findByFamily(
      gone.familyId,
      gone.provider,
    );
    return newer ? providerUnavailable() : notConnected();
  }
}
