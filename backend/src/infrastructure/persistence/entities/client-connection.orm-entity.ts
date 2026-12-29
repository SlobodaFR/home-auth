import { Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { ClientOrmEntity } from './client.orm-entity';

/** A capability an admin allowed to a client. */
@Entity({ name: 'client_connections' })
export class ClientConnectionOrmEntity {
  @PrimaryColumn({ type: 'text', name: 'client_id' })
  clientId!: string;

  @PrimaryColumn({ type: 'text' })
  capability!: string;

  @ManyToOne(() => ClientOrmEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'client_id' })
  client?: ClientOrmEntity;
}
