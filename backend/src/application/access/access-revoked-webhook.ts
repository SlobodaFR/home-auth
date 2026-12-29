import { Logger } from '@nestjs/common';
import { Client } from '../../domain/client/client';
import { WebhookNotifier } from '../../domain/shared/webhook-notifier';

/** Event carried by the logout webhook when a member loses access to one client. */
export const ACCESS_REVOKED_EVENT = 'access_revoked';

/**
 * Best-effort notification of ONE client that a user lost access: never blocks the caller, a
 * failure is only logged (client id, never the user id).
 */
export function notifyAccessRevoked(
  notifier: WebhookNotifier,
  logger: Logger,
  client: Client,
  userId: string,
): void {
  if (!client.logoutWebhookUrl) {
    return;
  }
  let delivery: Promise<void>;
  try {
    delivery = notifier.notify(
      client.logoutWebhookUrl,
      { userId, event: ACCESS_REVOKED_EVENT },
      client.activeWebhookSecrets(new Date()),
    );
  } catch (error: unknown) {
    delivery = Promise.reject(
      error instanceof Error ? error : new Error('unknown error'),
    );
  }
  delivery.catch((error: unknown) => {
    logger.warn(
      `Access-revoked webhook for client ${client.id} failed: ${String(error)}`,
    );
  });
}
