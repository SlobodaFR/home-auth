import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { FamilyOrmEntity } from './family.orm-entity';

@Entity({ name: 'family_invitations' })
export class FamilyInvitationOrmEntity {
  @PrimaryColumn('text')
  id!: string;

  @Index('IDX_family_invitations_family_id')
  @Column({ type: 'text', name: 'family_id' })
  familyId!: string;

  @Index('IDX_family_invitations_email')
  @Column('text')
  email!: string;

  @Column('text')
  name!: string;

  @Column('text')
  role!: string;

  /** No foreign key: the inviter leaving must not erase the audit trail of the invitation. */
  @Column({ type: 'text', name: 'invited_by_user_id' })
  invitedByUserId!: string;

  @Column('text')
  status!: string;

  @Column({ type: 'datetime', name: 'created_at' })
  createdAt!: Date;

  @Column({ type: 'datetime', name: 'expires_at' })
  expiresAt!: Date;

  @ManyToOne(() => FamilyOrmEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'family_id' })
  family?: FamilyOrmEntity;
}
