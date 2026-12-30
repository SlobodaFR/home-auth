import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ClientRepository } from '../../domain/client/client.repository';
import { ClientConnectionRepository } from '../../domain/connection/client-connection.repository';
import { Connection } from '../../domain/connection/connection';
import { ConnectionRepository } from '../../domain/connection/connection.repository';
import { CookidooConnector } from '../../domain/connection/cookidoo-connector';
import { FamilyRepository } from '../../domain/family/family.repository';
import { verifySecret } from '../../domain/shared/hash';
import { CookidooRateLimiter } from './client-rate-limiter';
import {
  connectionError,
  connectionsDisabled,
  notConnected,
} from './connection-errors';
import { CookidooBroker } from './cookidoo-broker';
import {
  Recipe,
  RecipeKind,
  RecipeRef,
  SEARCH_LIMIT,
  mapRecipe,
  mapSaved,
  mapSearch,
} from './cookidoo-recipes';

export interface CookidooCaller {
  clientId: string;
  clientSecret: string;
  familyId: string;
}

/**
 * Service-to-service: a family's Cookidoo recipes, read-only. Same order of checks as the Google
 * token: credentials (always verified), rate limit, permission, provider enabled, attachment and
 * connection (one 404 for all), then the call. Neither the session nor the password ever leaves.
 */
@Injectable()
export class CookidooRecipesUseCase {
  constructor(
    private readonly clients: ClientRepository,
    private readonly clientConnections: ClientConnectionRepository,
    private readonly families: FamilyRepository,
    private readonly connections: ConnectionRepository,
    private readonly connector: CookidooConnector,
    private readonly broker: CookidooBroker,
    private readonly limiter: CookidooRateLimiter,
  ) {}

  async search(
    caller: CookidooCaller,
    query: string,
  ): Promise<{ connection_id: string; recipes: RecipeRef[] }> {
    const connection = await this.authorize(caller);
    const data = await this.broker.call(connection, 'search_recipes', {
      query,
      page_size: SEARCH_LIMIT,
    });
    return { connection_id: connection.id, recipes: mapSearch(data) };
  }

  async saved(caller: CookidooCaller): Promise<{
    connection_id: string;
    shopping: RecipeRef[];
    custom: RecipeRef[];
  }> {
    const connection = await this.authorize(caller);
    const shopping = await this.broker.call(
      connection,
      'get_shopping_list_recipes',
      {},
    );
    const custom = await this.broker.call(
      connection,
      'list_custom_recipes',
      {},
    );
    return { connection_id: connection.id, ...mapSaved(shopping, custom) };
  }

  async get(
    caller: CookidooCaller,
    kind: RecipeKind,
    id: string,
  ): Promise<{ connection_id: string; recipe: Recipe }> {
    const connection = await this.authorize(caller);
    const data = await this.broker.call(
      connection,
      kind === 'custom' ? 'get_custom_recipe' : 'get_recipe_details',
      { id },
    );
    return { connection_id: connection.id, recipe: mapRecipe(kind, id, data) };
  }

  private async authorize(caller: CookidooCaller): Promise<Connection> {
    const client = await this.clients.findById(caller.clientId);
    const secretOk = await verifySecret(
      caller.clientSecret,
      client?.clientSecretHash ?? null,
    );
    if (!client || !secretOk) {
      throw new UnauthorizedException('Invalid client credentials');
    }
    this.limiter.check(client.id);
    if (!(await this.clientConnections.has(client.id, 'cookidoo.read'))) {
      throw connectionError(
        403,
        'CONNECTION_FORBIDDEN',
        'This client may not read Cookidoo.',
      );
    }
    if (!this.connector.enabled) {
      throw connectionsDisabled();
    }
    // Unknown family, not attached to this client, and not connected all look the same.
    const attached = (
      await this.families.findClientIds(caller.familyId)
    ).includes(client.id);
    const connection = attached
      ? await this.connections.findByFamily(caller.familyId, 'cookidoo')
      : null;
    if (!connection) {
      throw notConnected();
    }
    return connection;
  }
}
