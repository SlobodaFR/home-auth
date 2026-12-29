import { ConnectionProvider } from './connection';
import { MemberConnection } from './member-connection';

export abstract class MemberConnectionRepository {
  abstract findByUser(
    userId: string,
    provider: ConnectionProvider,
  ): Promise<MemberConnection | null>;
  abstract findById(id: string): Promise<MemberConnection | null>;
  /**
   * Atomically replaces the member's connection of that provider (new id), or creates it.
   * False, with nothing written, when the member no longer belongs to a family (the foreign key).
   */
  abstract replace(connection: MemberConnection): Promise<boolean>;
  /** Only if the row still has this id and is `connected`. */
  abstract markExpired(id: string): Promise<boolean>;
  abstract delete(id: string): Promise<void>;
  /** How many connections exist apart from these ids. */
  abstract countExcept(ids: readonly string[]): Promise<number>;
}
