import { Injectable, Logger } from '@nestjs/common';
import { Connection } from '../../domain/connection/connection';
import { ConnectionRepository } from '../../domain/connection/connection.repository';
import { GoogleOAuth } from '../../domain/connection/google-oauth';
import { SecretBox } from '../../domain/connection/secret-box';
import { GoogleTokenBroker, secretAad } from './google-token-broker';

/** Gives a connection back to its provider: revoke at Google (best effort), forget what is cached. */
@Injectable()
export class ConnectionDisposal {
  private readonly logger = new Logger(ConnectionDisposal.name);

  constructor(
    private readonly connections: ConnectionRepository,
    private readonly google: GoogleOAuth,
    private readonly secretBox: SecretBox,
    private readonly broker: GoogleTokenBroker,
  ) {}

  /** Never throws, so the caller always goes on to delete. Logs nothing but the failure kind. */
  async revokeAtProvider(connection: Connection): Promise<void> {
    try {
      const refreshToken = this.secretBox.decrypt(
        connection.encryptedSecret,
        secretAad(connection.id),
      );
      await this.google.revoke(refreshToken);
    } catch {
      this.logger.warn('Provider revocation skipped (could not be completed)');
    } finally {
      this.broker.evict(connection.id);
    }
  }

  /** Before a family is dissolved: its rows go with it through ON DELETE CASCADE. */
  async revokeForFamily(familyId: string): Promise<void> {
    const connections = await this.connections.findAllByFamily(familyId);
    await Promise.all(
      connections.map((connection) => this.revokeAtProvider(connection)),
    );
  }
}
