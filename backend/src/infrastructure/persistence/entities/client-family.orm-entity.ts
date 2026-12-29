import { Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { ClientOrmEntity } from './client.orm-entity';
import { FamilyOrmEntity } from './family.orm-entity';

/** A client attached to a family: its members reach the client without an explicit grant. */
@Entity({ name: 'client_families' })
export class ClientFamilyOrmEntity {
  @PrimaryColumn({ type: 'text', name: 'family_id' })
  familyId!: string;

  @Index('IDX_client_families_client_id')
  @PrimaryColumn({ type: 'text', name: 'client_id' })
  clientId!: string;

  @ManyToOne(() => FamilyOrmEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'family_id' })
  family?: FamilyOrmEntity;

  @ManyToOne(() => ClientOrmEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'client_id' })
  client?: ClientOrmEntity;
}
