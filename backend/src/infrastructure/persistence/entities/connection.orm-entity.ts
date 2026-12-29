import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { FamilyOrmEntity } from './family.orm-entity';

@Entity({ name: 'connections' })
@Index('UQ_connections_family_provider', ['familyId', 'provider'], {
  unique: true,
})
export class ConnectionOrmEntity {
  @PrimaryColumn({ type: 'text' })
  id!: string;

  @Column({ type: 'text', name: 'family_id' })
  familyId!: string;

  @Column({ type: 'text' })
  provider!: string;

  @Column({ type: 'text' })
  status!: string;

  @Column({ type: 'text', name: 'encrypted_secret' })
  encryptedSecret!: string;

  @Column({ type: 'datetime', name: 'created_at' })
  createdAt!: Date;

  @ManyToOne(() => FamilyOrmEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'family_id' })
  family?: FamilyOrmEntity;
}
