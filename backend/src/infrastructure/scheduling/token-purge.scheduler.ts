import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { PurgeExpiredTokensUseCase } from '../../application/auth/purge-expired-tokens.use-case';

const PURGE_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** Runs the expired-token purge at startup, then every six hours. A failure is logged, never thrown. */
@Injectable()
export class TokenPurgeScheduler
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(TokenPurgeScheduler.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly purgeExpiredTokens: PurgeExpiredTokensUseCase) {}

  onApplicationBootstrap(): void {
    this.run();
    this.timer = setInterval(() => {
      this.run();
    }, PURGE_INTERVAL_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private run(): void {
    this.purgeExpiredTokens
      .execute()
      .then(
        ({
          magicLinks,
          authorizationCodes,
          refreshTokens,
          familyInvitations,
        }) => {
          this.logger.log(
            `Purged expired tokens: ${magicLinks.toString()} magic links, ${authorizationCodes.toString()} authorization codes, ${refreshTokens.toString()} refresh tokens, ${familyInvitations.toString()} family invitations`,
          );
        },
      )
      .catch((error: unknown) => {
        // Class and SQLite code only (e.g. SQLITE_BUSY): no message, no data.
        const name = error instanceof Error ? error.name : 'unknown error';
        const code = (error as { code?: unknown } | null)?.code;
        this.logger.error(
          `Token purge failed (${typeof code === 'string' ? `${name} ${code}` : name})`,
        );
      });
  }
}
