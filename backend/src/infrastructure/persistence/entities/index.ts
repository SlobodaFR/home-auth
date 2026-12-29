import { AuthorizationCodeOrmEntity } from './authorization-code.orm-entity';
import { ClientAccessOrmEntity } from './client-access.orm-entity';
import { ClientConnectionOrmEntity } from './client-connection.orm-entity';
import { ClientFamilyOrmEntity } from './client-family.orm-entity';
import { ClientOrmEntity } from './client.orm-entity';
import { ConnectionOrmEntity } from './connection.orm-entity';
import { FamilyInvitationOrmEntity } from './family-invitation.orm-entity';
import { FamilyMemberOrmEntity } from './family-member.orm-entity';
import { FamilyOrmEntity } from './family.orm-entity';
import { MagicLinkTokenOrmEntity } from './magic-link-token.orm-entity';
import { RefreshTokenOrmEntity } from './refresh-token.orm-entity';
import { UserOrmEntity } from './user.orm-entity';

/** Single list of persisted entities: database module, repositories module, migrations and tests. */
export const ENTITIES = [
  UserOrmEntity,
  ClientOrmEntity,
  ClientAccessOrmEntity,
  AuthorizationCodeOrmEntity,
  RefreshTokenOrmEntity,
  MagicLinkTokenOrmEntity,
  FamilyOrmEntity,
  FamilyMemberOrmEntity,
  FamilyInvitationOrmEntity,
  ClientFamilyOrmEntity,
  ConnectionOrmEntity,
  ClientConnectionOrmEntity,
];
