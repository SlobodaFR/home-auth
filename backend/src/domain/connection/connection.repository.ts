import { Connection, ConnectionProvider } from './connection';

export abstract class ConnectionRepository {
  abstract findByFamily(
    familyId: string,
    provider: ConnectionProvider,
  ): Promise<Connection | null>;
  abstract findById(id: string): Promise<Connection | null>;
  abstract findAllByFamily(familyId: string): Promise<Connection[]>;
  /** Atomically replaces the family's connection of that provider (new id), or creates it. */
  abstract replace(connection: Connection): Promise<void>;
  /** Only if the row still has this id and is `connected`: false when it was replaced or deleted meanwhile. */
  abstract markExpired(id: string): Promise<boolean>;
  abstract delete(id: string): Promise<void>;
  /** How many connections exist apart from these ids. */
  abstract countExcept(ids: readonly string[]): Promise<number>;
}
