import { Injectable, Logger } from '@nestjs/common';
import { Connection } from '../../domain/connection/connection';
import { ConnectionRepository } from '../../domain/connection/connection.repository';
import { GoogleOAuth } from '../../domain/connection/google-oauth';
import { MemberConnection } from '../../domain/connection/member-connection';
import { MemberConnectionRepository } from '../../domain/connection/member-connection.repository';
import { SecretBox } from '../../domain/connection/secret-box';
import { FamilyRepository } from '../../domain/family/family.repository';
import {
  AnyConnection,
  GoogleTokenBroker,
  memberSecretAad,
  secretAad,
} from './google-token-broker';

/**
 * Gives connections back to their provider. Revoking a token cuts EVERY token of that Google
 * account for the application, and the same account can be linked as the family's and as a
 * member's own. So Google is only asked to revoke when NO OTHER Google connection remains in
 * home-auth, whatever the family; the connections going away do not count. Otherwise the
 * connection is just forgotten (the access may stay listed at Google: the interface says so).
 */
@Injectable()
export class ConnectionDisposal {
  private readonly logger = new Logger(ConnectionDisposal.name);

  constructor(
    private readonly connections: ConnectionRepository,
    private readonly memberConnections: MemberConnectionRepository,
    private readonly families: FamilyRepository,
    private readonly google: GoogleOAuth,
    private readonly secretBox: SecretBox,
    private readonly broker: GoogleTokenBroker,
  ) {}

  /**
   * Forgets the tokens held in memory, then revokes at Google when nothing else remains. Never
   * throws, so the caller always goes on to delete. Logs nothing but the failure kind.
   * Read the connections BEFORE the membership or the family is deleted: the cascade removes them.
   */
  async release(going: readonly AnyConnection[]): Promise<void> {
    for (const connection of going) {
      this.broker.evict(connection.id);
    }
    if (going.length === 0) {
      return;
    }
    try {
      const others =
        (await this.connections.countExcept(
          going.filter((c) => c instanceof Connection).map((c) => c.id),
          'google',
        )) +
        (await this.memberConnections.countExcept(
          going.filter((c) => c instanceof MemberConnection).map((c) => c.id),
        ));
      if (others > 0) {
        return;
      }
    } catch {
      // Cannot tell: do not revoke (it could cut another connection).
      this.logger.warn('Provider revocation skipped (could not be decided)');
      return;
    }
    await Promise.all(going.map((connection) => this.revoke(connection)));
  }

  /** A member's own connections, to read before their membership goes. */
  async ownedBy(userId: string): Promise<MemberConnection[]> {
    const own = await this.memberConnections.findByUser(userId, 'google');
    return own ? [own] : [];
  }

  /** The family's and its members' connections, before the family is dissolved. */
  async revokeForFamily(familyId: string): Promise<void> {
    const members = await this.families.findMembers(familyId);
    const own = (
      await Promise.all(members.map((m) => this.ownedBy(m.userId)))
    ).flat();
    const family = await this.connections.findAllByFamily(familyId, 'google');
    await this.release([...family, ...own]);
  }

  private async revoke(connection: AnyConnection): Promise<void> {
    try {
      const refreshToken = this.secretBox.decrypt(
        connection.encryptedSecret,
        connection instanceof MemberConnection
          ? memberSecretAad(connection.id)
          : secretAad(connection.id),
      );
      await this.google.revoke(refreshToken);
    } catch {
      this.logger.warn('Provider revocation skipped (could not be completed)');
    }
  }
}
