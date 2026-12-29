import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { FamilyMemberOrmEntity } from './family-member.orm-entity';

/**
 * A member's own external account. The foreign key is the MEMBERSHIP (`family_members.user_id`),
 * not the user: leaving, being removed or the dissolution of the family deletes the row. A role
 * change must stay an UPDATE, never a delete and re-insert, or this row would go with it.
 */
@Entity({ name: 'member_connections' })
@Index('UQ_member_connections_user_provider', ['userId', 'provider'], {
  unique: true,
})
export class MemberConnectionOrmEntity {
  @PrimaryColumn({ type: 'text' })
  id!: string;

  @Column({ type: 'text', name: 'user_id' })
  userId!: string;

  @Column({ type: 'text' })
  provider!: string;

  @Column({ type: 'text' })
  status!: string;

  @Column({ type: 'text', name: 'encrypted_secret' })
  encryptedSecret!: string;

  @Column({ type: 'datetime', name: 'created_at' })
  createdAt!: Date;

  @ManyToOne(() => FamilyMemberOrmEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id', referencedColumnName: 'userId' })
  member?: FamilyMemberOrmEntity;
}
