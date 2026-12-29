import { FamilyInvitation } from './family-invitation';

export type AcceptOutcome = 'accepted' | 'unavailable' | 'already_member';

/** Port (driven side) implemented by the infrastructure layer. */
export abstract class FamilyInvitationRepository {
  /** Cancels the pending invitation for the same family and email, then stores this one. */
  abstract replacePending(invitation: FamilyInvitation): Promise<void>;
  abstract findById(id: string): Promise<FamilyInvitation | null>;
  /** Pending and not expired at `now`, newest first. */
  abstract findPendingByFamily(
    familyId: string,
    now: Date,
  ): Promise<FamilyInvitation[]>;
  abstract findPendingByEmail(
    email: string,
    now: Date,
  ): Promise<FamilyInvitation[]>;
  /** Invitations created since `since`, whatever became of them (daily sending limit). */
  abstract countCreatedSince(familyId: string, since: Date): Promise<number>;
  /** Atomic: true for the single caller that moved a pending invitation to cancelled. */
  abstract cancel(id: string, familyId: string): Promise<boolean>;
  abstract decline(id: string, now: Date): Promise<boolean>;
  /**
   * Atomic and all-or-nothing: claims the pending invitation and adds the user to its family.
   * `unavailable`: no longer pending (accepted, cancelled, expired, another click won).
   * `already_member`: the user has a family, nothing was claimed.
   */
  abstract accept(
    invitation: FamilyInvitation,
    userId: string,
    now: Date,
  ): Promise<AcceptOutcome>;
  /**
   * Deletes invitations that are expired or no longer pending, once they are older than the
   * daily sending window (the window still counts them). Returns how many.
   */
  abstract purge(now: Date): Promise<number>;
}
