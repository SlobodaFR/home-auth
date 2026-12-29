import type { CookieOptions } from 'express';

/**
 * Cookie carrying the sealed linking state. `__Host-` in production (Secure, Path=/, no Domain):
 * a sibling *.sloboda.fr subdomain cannot set or overwrite it. Plain name over http in development.
 * NODE_ENV is read when called, never at import.
 */
export function linkCookieName(
  nodeEnv: string | undefined = process.env.NODE_ENV,
): string {
  return nodeEnv === 'production' ? '__Host-auth_link' : 'auth_link';
}

/** Used both to set and to clear it (a __Host- cookie is only cleared with these). */
export function linkCookieOptions(
  nodeEnv: string | undefined = process.env.NODE_ENV,
): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: nodeEnv === 'production',
    path: '/',
  };
}
