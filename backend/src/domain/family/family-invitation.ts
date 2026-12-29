import { AssignableRole, isAssignableRole } from './family-role';

export type InvitationStatus =
  | 'pending'
  | 'accepted'
  | 'declined'
  | 'cancelled';

export interface FamilyInvitationProps {
  id: string;
  familyId: string;
  email: string;
  name: string;
  role: AssignableRole;
  invitedByUserId: string;
  status: InvitationStatus;
  createdAt: Date;
  expiresAt: Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;
export const INVITATION_TTL_MS = 7 * DAY_MS;
export const MAX_PENDING_INVITATIONS = 10;
export const MAX_INVITATIONS_PER_DAY = 20;
/** Window of the daily sending limit: rows are kept at least this long, whatever their outcome. */
export const INVITATION_SEND_WINDOW_MS = DAY_MS;
export const INVITATION_NAME_MAX_LENGTH = 50;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * An offer to join a family, addressed to an email. Single use: it leaves `pending` once
 * accepted, declined or cancelled (a re-invitation cancels the previous one).
 */
export class FamilyInvitation {
  private constructor(private readonly props: FamilyInvitationProps) {}

  static issue(
    props: Omit<FamilyInvitationProps, 'status' | 'createdAt' | 'expiresAt'> & {
      now?: Date;
    },
  ): FamilyInvitation {
    const now = props.now ?? new Date();
    const email = props.email.trim().toLowerCase();
    if (!EMAIL_PATTERN.test(email)) {
      throw new Error('Invalid invitation email address');
    }
    const name = props.name.trim();
    if (!name || name.length > INVITATION_NAME_MAX_LENGTH) {
      throw new Error(
        `Invitation name must be 1 to ${INVITATION_NAME_MAX_LENGTH.toString()} characters`,
      );
    }
    if (!isAssignableRole(props.role)) {
      throw new Error('Invalid invitation role');
    }
    return new FamilyInvitation({
      id: props.id,
      familyId: props.familyId,
      email,
      name,
      role: props.role,
      invitedByUserId: props.invitedByUserId,
      status: 'pending',
      createdAt: now,
      expiresAt: new Date(now.getTime() + INVITATION_TTL_MS),
    });
  }

  static fromPersistence(props: FamilyInvitationProps): FamilyInvitation {
    return new FamilyInvitation({ ...props });
  }

  get id(): string {
    return this.props.id;
  }
  get familyId(): string {
    return this.props.familyId;
  }
  get email(): string {
    return this.props.email;
  }
  get name(): string {
    return this.props.name;
  }
  get role(): AssignableRole {
    return this.props.role;
  }
  get invitedByUserId(): string {
    return this.props.invitedByUserId;
  }
  get status(): InvitationStatus {
    return this.props.status;
  }
  get createdAt(): Date {
    return this.props.createdAt;
  }
  get expiresAt(): Date {
    return this.props.expiresAt;
  }

  isPending(now: Date): boolean {
    return (
      this.props.status === 'pending' &&
      now.getTime() <= this.props.expiresAt.getTime()
    );
  }

  toProps(): FamilyInvitationProps {
    return { ...this.props };
  }
}
