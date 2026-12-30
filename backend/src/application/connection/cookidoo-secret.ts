import {
  CookidooCookies,
  CookidooLocalization,
  CookidooSession,
} from '../../domain/connection/cookidoo-connector';
import { SecretBox } from '../../domain/connection/secret-box';

/** What the sealed secret of a Cookidoo connection holds. The password is null once the connection has expired. */
export interface CookidooSecret {
  email: string;
  password: string | null;
  cookies: CookidooCookies;
  localization: CookidooLocalization;
}

export const cookidooAad = (connectionId: string) => `${connectionId}:cookidoo`;

export function sealCookidooSecret(
  box: SecretBox,
  connectionId: string,
  secret: CookidooSecret,
): string {
  return box.encrypt(JSON.stringify(secret), cookidooAad(connectionId));
}

/** Throws when the secret cannot be opened or is not of the expected shape (callers answer 502). */
export function openCookidooSecret(
  box: SecretBox,
  connectionId: string,
  encrypted: string,
): CookidooSecret {
  const parsed: unknown = JSON.parse(
    box.decrypt(encrypted, cookidooAad(connectionId)),
  );
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    typeof (parsed as Record<string, unknown>).email !== 'string' ||
    !Array.isArray((parsed as Record<string, unknown>).cookies) ||
    !(parsed as Record<string, unknown>).localization
  ) {
    throw new Error('Unexpected secret shape');
  }
  const secret = parsed as CookidooSecret;
  return {
    ...secret,
    password: typeof secret.password === 'string' ? secret.password : null,
  };
}

export const sessionOf = (secret: CookidooSecret): CookidooSession => ({
  cookies: secret.cookies,
  localization: secret.localization,
});
