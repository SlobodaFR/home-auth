import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { FamilyOrmEntity } from './family.orm-entity';
import { UserOrmEntity } from './user.orm-entity';

/** `user_id` is the primary key: a user belongs to at most one family, enforced by the database. */
@Entity({ name: 'family_members' })
export class FamilyMemberOrmEntity {
  @PrimaryColumn({ type: 'text', name: 'user_id' })
  userId!: string;

  @Index('IDX_family_members_family_id')
  @Column({ type: 'text', name: 'family_id' })
  familyId!: string;

  @Column('text')
  role!: string;

  @ManyToOne(() => UserOrmEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: UserOrmEntity;

  @ManyToOne(() => FamilyOrmEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'family_id' })
  family?: FamilyOrmEntity;
}
