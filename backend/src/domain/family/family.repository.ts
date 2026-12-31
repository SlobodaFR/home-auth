import { Family } from './family';
import { FamilyMember } from './family-member';
import { AdminAddableRole, AssignableRole } from './family-role';

export interface ClientAttachment {
  familyId: string;
  clientId: string;
}

/**
 * Port (driven side) implemented by the infrastructure layer. Deleting a family, a client or a
 * user cascades to the rows that depend on it (members, attachments), enforced by the database.
 */
export abstract class FamilyRepository {
  /** Creates the family and its owner together; false when the owner already belongs to a family. */
  abstract createWithOwner(
    family: Family,
    ownerUserId: string,
  ): Promise<boolean>;
  abstract findById(id: string): Promise<Family | null>;
  abstract findAll(): Promise<Family[]>;
  abstract save(family: Family): Promise<void>;
  /** Also removes members and attachments. */
  abstract delete(id: string): Promise<void>;

  abstract findMembership(userId: string): Promise<FamilyMember | null>;
  abstract findMembers(familyId: string): Promise<FamilyMember[]>;
  abstract findAllMembers(): Promise<FamilyMember[]>;
  /**
   * Adds a user as adult, child or screen. 'taken': the user already belongs to a family (this one or
   * another; the caller reads findMembership to tell). 'missing': the family or the user does
   * not exist (any more). Nothing is written in both cases.
   */
  abstract addMember(
    familyId: string,
    userId: string,
    role: AdminAddableRole,
  ): Promise<'added' | 'taken' | 'missing'>;
  /**
   * Changes the role of a member who is neither the owner nor a screen (the condition is in the
   * UPDATE itself, not only in the read before it); false otherwise.
   */
  abstract setRole(
    familyId: string,
    userId: string,
    role: AssignableRole,
  ): Promise<boolean>;
  /** Removes a member who is not the owner; false when there was nothing to remove. */
  abstract removeMember(familyId: string, userId: string): Promise<boolean>;

  abstract attachClient(familyId: string, clientId: string): Promise<void>;
  abstract detachClient(familyId: string, clientId: string): Promise<void>;
  abstract findClientIds(familyId: string): Promise<string[]>;
  abstract findAllAttachments(): Promise<ClientAttachment[]>;
  /** Ids of the families attached to the client, in attachment order. */
  abstract findAttachedFamilyIds(clientId: string): Promise<string[]>;
  /** Members of every family attached to the client. */
  abstract findMembersAttachedToClient(
    clientId: string,
  ): Promise<FamilyMember[]>;
  /** The user's membership, only when their family is attached to the client. */
  abstract findAttachedMembership(
    userId: string,
    clientId: string,
  ): Promise<FamilyMember | null>;
}
