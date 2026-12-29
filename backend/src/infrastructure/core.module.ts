import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccessRevocation } from '../application/access/access-revocation';
import { EffectiveClientAccess } from '../application/access/effective-client-access';
import { FamilyViewBuilder } from '../application/family/family-view';
import { PurgeExpiredTokensUseCase } from '../application/auth/purge-expired-tokens.use-case';
import { ResolveSessionUseCase } from '../application/auth/resolve-session.use-case';
import { AuthorizationCodeRepository } from '../domain/auth/authorization-code.repository';
import { MagicLinkTokenRepository } from '../domain/auth/magic-link-token.repository';
import { RefreshTokenRepository } from '../domain/auth/refresh-token.repository';
import { SessionService } from '../domain/auth/session.service';
import { TokenService } from '../domain/auth/token.service';
import { ClientRepository } from '../domain/client/client.repository';
import { ClientAccessRepository } from '../domain/client-access/client-access.repository';
import { FamilyInvitationRepository } from '../domain/family/family-invitation.repository';
import { FamilyRepository } from '../domain/family/family.repository';
import { AvatarStorage } from '../domain/shared/avatar-storage';
import { EmailSender } from '../domain/shared/email-sender';
import { FeatureFlags } from '../domain/shared/feature-flags';
import { Telemetry } from '../domain/shared/telemetry';
import { WebhookNotifier } from '../domain/shared/webhook-notifier';
import { UserRepository } from '../domain/user/user.repository';
import { AccessTokenGuard } from '../interfaces/http/guards/access-token.guard';
import { AdminGuard } from '../interfaces/http/guards/admin.guard';
import { SameOriginGuard } from '../interfaces/http/guards/same-origin.guard';
import { SessionAuthGuard } from '../interfaces/http/guards/session-auth.guard';
import { JwksTokenService } from './auth/jwks-token.service';
import { JwtSessionService } from './auth/jwt-session.service';
import { RsaKeyProvider } from './auth/rsa-key-provider';
import { ResendEmailSender } from './email/resend-email-sender';
import { createFeatureFlags } from './feature-flags/openfeature-feature-flags';
import { RuntimeHealthMonitor } from './observability/runtime-health.monitor';
import { ENTITIES } from './persistence/entities';
import { TypeOrmAuthorizationCodeRepository } from './persistence/repositories/typeorm-authorization-code.repository';
import { TypeOrmClientAccessRepository } from './persistence/repositories/typeorm-client-access.repository';
import { TypeOrmClientRepository } from './persistence/repositories/typeorm-client.repository';
import { TypeOrmFamilyInvitationRepository } from './persistence/repositories/typeorm-family-invitation.repository';
import { TypeOrmFamilyRepository } from './persistence/repositories/typeorm-family.repository';
import { TypeOrmMagicLinkTokenRepository } from './persistence/repositories/typeorm-magic-link-token.repository';
import { TypeOrmRefreshTokenRepository } from './persistence/repositories/typeorm-refresh-token.repository';
import { TypeOrmUserRepository } from './persistence/repositories/typeorm-user.repository';
import {
  connectionsExports,
  connectionsProviders,
} from './connections/connections.providers';
import { TokenPurgeScheduler } from './scheduling/token-purge.scheduler';
import { S3AvatarStorage } from './storage/s3-avatar-storage';
import { createPostHogTelemetry } from './telemetry/posthog-telemetry';
import { HttpWebhookNotifier } from './webhook/http-webhook-notifier';

/**
 * Wires domain ports to their infrastructure implementations and exposes
 * shared HTTP guards. Imported once by AppModule.
 */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature(ENTITIES)],
  providers: [
    RsaKeyProvider,
    { provide: UserRepository, useClass: TypeOrmUserRepository },
    { provide: ClientRepository, useClass: TypeOrmClientRepository },
    {
      provide: ClientAccessRepository,
      useClass: TypeOrmClientAccessRepository,
    },
    {
      provide: AuthorizationCodeRepository,
      useClass: TypeOrmAuthorizationCodeRepository,
    },
    {
      provide: RefreshTokenRepository,
      useClass: TypeOrmRefreshTokenRepository,
    },
    {
      provide: MagicLinkTokenRepository,
      useClass: TypeOrmMagicLinkTokenRepository,
    },
    { provide: FamilyRepository, useClass: TypeOrmFamilyRepository },
    {
      provide: FamilyInvitationRepository,
      useClass: TypeOrmFamilyInvitationRepository,
    },
    { provide: TokenService, useClass: JwksTokenService },
    { provide: SessionService, useClass: JwtSessionService },
    { provide: EmailSender, useClass: ResendEmailSender },
    { provide: AvatarStorage, useClass: S3AvatarStorage },
    { provide: WebhookNotifier, useClass: HttpWebhookNotifier },
    {
      provide: Telemetry,
      useFactory: createPostHogTelemetry,
      inject: [ConfigService],
    },
    {
      provide: FeatureFlags,
      useFactory: () => createFeatureFlags(process.env),
    },
    ...connectionsProviders,
    RuntimeHealthMonitor,
    PurgeExpiredTokensUseCase,
    ResolveSessionUseCase,
    EffectiveClientAccess,
    AccessRevocation,
    FamilyViewBuilder,
    TokenPurgeScheduler,
    SessionAuthGuard,
    SameOriginGuard,
    AdminGuard,
    AccessTokenGuard,
  ],
  exports: [
    UserRepository,
    ClientRepository,
    ClientAccessRepository,
    FamilyRepository,
    FamilyInvitationRepository,
    EffectiveClientAccess,
    AccessRevocation,
    FamilyViewBuilder,
    AuthorizationCodeRepository,
    RefreshTokenRepository,
    MagicLinkTokenRepository,
    TokenService,
    SessionService,
    EmailSender,
    AvatarStorage,
    WebhookNotifier,
    Telemetry,
    FeatureFlags,
    RuntimeHealthMonitor,
    ResolveSessionUseCase,
    SessionAuthGuard,
    SameOriginGuard,
    AdminGuard,
    AccessTokenGuard,
    ...connectionsExports,
  ],
})
export class CoreModule {}
