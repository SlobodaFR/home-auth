import { Logger } from '@nestjs/common';
import { EmailMessage, EmailSender } from '../../domain/shared/email-sender';

/**
 * Fire-and-forget delivery: never throws and never rejects, even a sender failing before it
 * returns a promise. Callers do not wait for it (waiting would make known addresses answer
 * measurably slower than unknown ones). A failure is logged by error name only: provider errors
 * can echo the address.
 */
export function deliverInBackground(
  sender: EmailSender,
  message: EmailMessage,
  logger: Logger,
  label: string,
): void {
  let delivery: Promise<void>;
  try {
    delivery = sender.send(message);
  } catch (error: unknown) {
    delivery = Promise.reject(
      error instanceof Error ? error : new Error('unknown error'),
    );
  }
  delivery.catch((error: unknown) => {
    logger.error(
      `${label} email delivery failed (${error instanceof Error ? error.name : 'unknown error'})`,
    );
  });
}
