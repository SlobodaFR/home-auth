import { InitialSchema1794400000000 } from './1794400000000-InitialSchema';
import { AddClientWebhookSecrets1794600000000 } from './1794600000000-AddClientWebhookSecrets';
import { AddUserSessionVersion1794700000000 } from './1794700000000-AddUserSessionVersion';
import { AddRefreshTokenFamilies1794800000000 } from './1794800000000-AddRefreshTokenFamilies';
import { AddTokenReuseMarkers1794900000000 } from './1794900000000-AddTokenReuseMarkers';
import { AddConnections1795100000000 } from './1795100000000-AddConnections';
import { AddFamilies1795000000000 } from './1795000000000-AddFamilies';
import { AddMemberConnections1795300000000 } from './1795300000000-AddMemberConnections';
import { ClearFamilyInvitations1795200000000 } from './1795200000000-ClearFamilyInvitations';

/**
 * Migrations, in order. Listed as classes (no glob) so src/*.ts and dist/*.js cannot diverge.
 * Every entity change needs a new migration here: the migrations spec fails otherwise.
 */
export const MIGRATIONS = [
  InitialSchema1794400000000,
  AddClientWebhookSecrets1794600000000,
  AddUserSessionVersion1794700000000,
  AddRefreshTokenFamilies1794800000000,
  AddTokenReuseMarkers1794900000000,
  AddFamilies1795000000000,
  AddConnections1795100000000,
  ClearFamilyInvitations1795200000000,
  AddMemberConnections1795300000000,
];
