import { FamilyRole, isFamilyRole } from './family-role';

export interface FamilyMemberProps {
  familyId: string;
  userId: string;
  role: FamilyRole;
}

/** A user belongs to at most one family (unique user id in the store). */
export class FamilyMember {
  private constructor(private readonly props: FamilyMemberProps) {}

  static create(props: FamilyMemberProps): FamilyMember {
    if (!props.familyId.trim() || !props.userId.trim()) {
      throw new Error('Family member ids must not be empty');
    }
    if (!isFamilyRole(props.role)) {
      throw new Error('Invalid family role');
    }
    return new FamilyMember({ ...props });
  }

  get familyId(): string {
    return this.props.familyId;
  }

  get userId(): string {
    return this.props.userId;
  }

  get role(): FamilyRole {
    return this.props.role;
  }
}
