import { randomBytes } from 'node:crypto';
import { Client } from '../../domain/client/client';
import { ClientConnectionRepository } from '../../domain/connection/client-connection.repository';
import { Capability, Connection } from '../../domain/connection/connection';
import { ConnectionRepository } from '../../domain/connection/connection.repository';
import {
  GOOGLE_SCOPES,
  GoogleGrant,
  GoogleOAuth,
  GoogleTokens,
  ProviderGrantRevoked,
  ProviderUnavailable,
} from '../../domain/connection/google-oauth';
import { hashSecret } from '../../domain/shared/hash';
import {
  AesGcmLinkCookieSealer,
  AesGcmSecretBox,
} from '../../infrastructure/connections/aes-gcm-secret-box';
import { ConnectionDisposal } from '../connection/connection-disposal';
import { ClientRateLimiter } from '../connection/client-rate-limiter';
import {
  CompleteGoogleLinkUseCase,
  ListConnectionsUseCase,
  StartGoogleLinkUseCase,
  UnlinkGoogleUseCase,
} from '../connection/google-connection.use-cases';
import {
  GoogleTokenBroker,
  secretAad,
} from '../connection/google-token-broker';
import { GoogleTokenUseCase } from '../connection/google-token.use-case';
import { familyHarness } from './family-harness';

export class InMemoryConnectionRepository extends ConnectionRepository {
  readonly rows = new Map<string, Connection>();

  findByFamily(familyId: string, _provider?: 'google') {
    return Promise.resolve(
      [...this.rows.values()].find((c) => c.familyId === familyId) ?? null,
    );
  }
  findById(id: string) {
    return Promise.resolve(this.rows.get(id) ?? null);
  }
  findAllByFamily(familyId: string) {
    return Promise.resolve(
      [...this.rows.values()].filter((c) => c.familyId === familyId),
    );
  }
  replace(connection: Connection) {
    for (const [id, c] of this.rows) {
      if (c.familyId === connection.familyId) {
        this.rows.delete(id);
      }
    }
    this.rows.set(connection.id, connection);
    return Promise.resolve();
  }
  markExpired(id: string) {
    const c = this.rows.get(id);
    if (!c || c.status !== 'connected') {
      return Promise.resolve(false);
    }
    this.rows.set(
      id,
      Connection.create({
        id: c.id,
        familyId: c.familyId,
        provider: c.provider,
        status: 'expired',
        encryptedSecret: c.encryptedSecret,
        createdAt: c.createdAt,
      }),
    );
    return Promise.resolve(true);
  }
  delete(id: string) {
    this.rows.delete(id);
    return Promise.resolve();
  }
}

export class InMemoryClientConnectionRepository extends ClientConnectionRepository {
  private readonly rows = new Set<string>();
  allow(clientId: string, capability: Capability) {
    this.rows.add(`${clientId}|${capability}`);
    return Promise.resolve();
  }
  revoke(clientId: string, capability: Capability) {
    this.rows.delete(`${clientId}|${capability}`);
    return Promise.resolve();
  }
  list(clientId: string) {
    return Promise.resolve(
      ['google-calendar.events' as const].filter((c) =>
        this.rows.has(`${clientId}|${c}`),
      ),
    );
  }
  has(clientId: string, capability: Capability) {
    return Promise.resolve(this.rows.has(`${clientId}|${capability}`));
  }
}

/** A scriptable Google: tokens are `access-<n>`; failures are switched on by tests. */
export class FakeGoogleOAuth extends GoogleOAuth {
  enabled = true;
  scopesGranted: string[] = [...GOOGLE_SCOPES];
  refreshTokenIssued: string | null = 'REFRESH-SECRET-1';
  refreshCalls = 0;
  revoked: string[] = [];
  exchanges = 0;
  mode: 'ok' | 'revoked' | 'down' = 'ok';
  /** Holds `refresh` until released, to interleave other operations. */
  gate: Promise<void> | null = null;
  private counter = 0;
  expiresIn = 3600;

  authorizationUrl(input: { state: string; codeChallenge: string }) {
    return `https://accounts.example/auth?state=${input.state}&cc=${input.codeChallenge}`;
  }
  exchangeCode(): Promise<GoogleGrant> {
    this.exchanges += 1;
    if (this.mode === 'down') {
      return Promise.reject(new ProviderUnavailable());
    }
    return Promise.resolve({
      accessToken: 'access-first',
      expiresInSeconds: 3600,
      scopes: this.scopesGranted,
      refreshToken: this.refreshTokenIssued,
    });
  }
  async refresh(): Promise<GoogleTokens> {
    this.refreshCalls += 1;
    await this.gate;
    if (this.mode === 'revoked') {
      throw new ProviderGrantRevoked();
    }
    if (this.mode === 'down') {
      throw new ProviderUnavailable();
    }
    this.counter += 1;
    return {
      accessToken: `access-${this.counter.toString()}`,
      expiresInSeconds: this.expiresIn,
      scopes: [...GOOGLE_SCOPES],
    };
  }
  revoke(refreshToken: string): Promise<void> {
    this.revoked.push(refreshToken);
    return Promise.resolve();
  }
}

export const CLIENT_SECRET = 's3cret';

/** The family harness plus connections: "app" has a real secret hash and the google-calendar.events permission. */
export async function connectionHarness() {
  const base = await familyHarness();
  await base.clients.save(
    Client.create({
      id: 'app',
      name: 'Mon appli',
      clientSecretHash: await hashSecret(CLIENT_SECRET),
      redirectUris: ['https://app.example.com/cb?x=1'],
      logoutWebhookUrl: 'https://app.example.com/hook',
      webhookSecret: 'whsec',
      createdAt: new Date(),
    }),
  );
  const masterKey = randomBytes(32);
  const secretBox = new AesGcmSecretBox(masterKey);
  const sealer = new AesGcmLinkCookieSealer(masterKey);
  const connections = new InMemoryConnectionRepository();
  const permissions = new InMemoryClientConnectionRepository();
  await permissions.allow('app', 'google-calendar.events');
  const google = new FakeGoogleOAuth();
  const broker = new GoogleTokenBroker(connections, google, secretBox);
  const disposal = new ConnectionDisposal(
    connections,
    google,
    secretBox,
    broker,
  );

  const seed = async (familyId = 'f1', refreshToken = 'REFRESH-SECRET-0') => {
    const id = `conn-${(connections.rows.size + 1).toString()}`;
    const connection = Connection.create({
      id,
      familyId,
      provider: 'google',
      status: 'connected',
      encryptedSecret: secretBox.encrypt(refreshToken, secretAad(id)),
      createdAt: new Date(),
    });
    await connections.replace(connection);
    return connection;
  };

  return {
    ...base,
    masterKey,
    secretBox,
    sealer,
    connections,
    permissions,
    google,
    broker,
    disposal,
    seed,
    list: new ListConnectionsUseCase(base.families, connections, google),
    start: new StartGoogleLinkUseCase(base.families, google, sealer),
    complete: new CompleteGoogleLinkUseCase(
      base.families,
      connections,
      google,
      sealer,
      secretBox,
    ),
    unlink: new UnlinkGoogleUseCase(
      base.families,
      connections,
      disposal,
      google,
    ),
    token: new GoogleTokenUseCase(
      base.clients,
      permissions,
      base.families,
      connections,
      google,
      broker,
      new ClientRateLimiter(),
    ),
  };
}

export type ConnectionHarness = Awaited<ReturnType<typeof connectionHarness>>;
