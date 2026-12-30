import { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ClientRateLimiter,
  CookidooRateLimiter,
} from '../../application/connection/client-rate-limiter';
import { CookidooBroker } from '../../application/connection/cookidoo-broker';
import { CookidooLinkLimiter } from '../../application/connection/cookidoo-connection.use-cases';
import { ConnectionDisposal } from '../../application/connection/connection-disposal';
import { GoogleTokenBroker } from '../../application/connection/google-token-broker';
import { ClientConnectionRepository } from '../../domain/connection/client-connection.repository';
import { ConnectionRepository } from '../../domain/connection/connection.repository';
import { CookidooConnector } from '../../domain/connection/cookidoo-connector';
import { GoogleOAuth } from '../../domain/connection/google-oauth';
import { MemberConnectionRepository } from '../../domain/connection/member-connection.repository';
import {
  LinkCookieSealer,
  SecretBox,
} from '../../domain/connection/secret-box';
import { TypeOrmClientConnectionRepository } from '../persistence/repositories/typeorm-client-connection.repository';
import { TypeOrmMemberConnectionRepository } from '../persistence/repositories/typeorm-member-connection.repository';
import { TypeOrmConnectionRepository } from '../persistence/repositories/typeorm-connection.repository';
import {
  AesGcmLinkCookieSealer,
  AesGcmSecretBox,
  UnconfiguredLinkCookieSealer,
  UnconfiguredSecretBox,
} from './aes-gcm-secret-box';
import { ConnectionsConfig, loadConnectionsConfig } from './connections-config';
import {
  DisabledCookidooConnector,
  HttpCookidooConnector,
} from './http-cookidoo-connector';
import { DisabledGoogleOAuth, HttpGoogleOAuth } from './http-google-oauth';

const CONNECTIONS_CONFIG = Symbol('CONNECTIONS_CONFIG');

const ENV_NAMES = [
  'NODE_ENV',
  'CONNECTIONS_ENCRYPTION_KEY',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_OAUTH_AUTH_URL',
  'GOOGLE_OAUTH_TOKEN_URL',
  'GOOGLE_OAUTH_REVOKE_URL',
  'COOKIDOO_CONNECTOR_URL',
  'COOKIDOO_CONNECTOR_SECRET',
] as const;

/** Same validation as at startup (validateEnv): an invalid configuration never reaches here. */
export function connectionsConfigFrom(
  config: ConfigService,
): ConnectionsConfig {
  return loadConnectionsConfig(
    Object.fromEntries(
      ENV_NAMES.map((name) => [name, config.get<string>(name)]),
    ),
  );
}

/** Origin of this service: Google sends the browser back to `<origin>/connections/google/callback`. */
export function googleRedirectUri(config: ConfigService): string {
  const base = config.get<string>('AUTH_BASE_URL', 'http://localhost:3000');
  return `${new URL(base).origin}/connections/google/callback`;
}

export const connectionsProviders: Provider[] = [
  {
    provide: CONNECTIONS_CONFIG,
    useFactory: connectionsConfigFrom,
    inject: [ConfigService],
  },
  {
    provide: SecretBox,
    useFactory: (config: ConnectionsConfig) =>
      config.encryptionKey
        ? new AesGcmSecretBox(config.encryptionKey)
        : new UnconfiguredSecretBox(),
    inject: [CONNECTIONS_CONFIG],
  },
  {
    provide: LinkCookieSealer,
    useFactory: (config: ConnectionsConfig) =>
      config.encryptionKey
        ? new AesGcmLinkCookieSealer(config.encryptionKey)
        : new UnconfiguredLinkCookieSealer(),
    inject: [CONNECTIONS_CONFIG],
  },
  {
    provide: GoogleOAuth,
    useFactory: (config: ConnectionsConfig, env: ConfigService) =>
      config.google
        ? new HttpGoogleOAuth({
            ...config.google,
            redirectUri: googleRedirectUri(env),
          })
        : new DisabledGoogleOAuth(),
    inject: [CONNECTIONS_CONFIG, ConfigService],
  },
  {
    provide: CookidooConnector,
    useFactory: (config: ConnectionsConfig) =>
      config.cookidoo
        ? new HttpCookidooConnector(config.cookidoo)
        : new DisabledCookidooConnector(),
    inject: [CONNECTIONS_CONFIG],
  },
  { provide: ConnectionRepository, useClass: TypeOrmConnectionRepository },
  {
    provide: MemberConnectionRepository,
    useClass: TypeOrmMemberConnectionRepository,
  },
  {
    provide: ClientConnectionRepository,
    useClass: TypeOrmClientConnectionRepository,
  },
  GoogleTokenBroker,
  CookidooBroker,
  CookidooLinkLimiter,
  ConnectionDisposal,
  ClientRateLimiter,
  CookidooRateLimiter,
];

export const connectionsExports = [
  SecretBox,
  LinkCookieSealer,
  GoogleOAuth,
  CookidooConnector,
  ConnectionRepository,
  MemberConnectionRepository,
  ClientConnectionRepository,
  GoogleTokenBroker,
  CookidooBroker,
  CookidooLinkLimiter,
  ConnectionDisposal,
  ClientRateLimiter,
  CookidooRateLimiter,
];
