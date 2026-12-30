import { Connection, ConnectionProvider } from './connection';

export abstract class ConnectionRepository {
  abstract findByFamily(
    familyId: string,
    provider: ConnectionProvider,
  ): Promise<Connection | null>;
  abstract findById(id: string): Promise<Connection | null>;
  abstract findAllByFamily(
    familyId: string,
    provider: ConnectionProvider,
  ): Promise<Connection[]>;
  /** Atomically replaces the family's connection of that provider (new id), or creates it. */
  abstract replace(connection: Connection): Promise<void>;
  /**
   * Only if the row still has this id and is `connected`: false when it was replaced or deleted
   * meanwhile. With `encryptedSecret` the secret is rewritten in the same statement (the Cookidoo
   * password is erased the moment the connection expires).
   */
  abstract markExpired(id: string, encryptedSecret?: string): Promise<boolean>;
  /** Rewrites the secret (renewed cookies), only if the row still has this id and is `connected`. */
  abstract updateSecret(id: string, encryptedSecret: string): Promise<boolean>;
  abstract delete(id: string): Promise<void>;
  /** How many connections of that provider exist apart from these ids. */
  abstract countExcept(
    ids: readonly string[],
    provider: ConnectionProvider,
  ): Promise<number>;
}
