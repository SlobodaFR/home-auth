/** Where a French Cookidoo account lives: the only localization home-auth supports. */
export interface CookidooLocalization {
  countryCode: string;
  language: string;
  url: string;
}

/** What the connector keeps of a logged-in session: cookies, opaque to home-auth. */
export type CookidooCookies = Record<string, unknown>[];

export interface CookidooSession {
  cookies: CookidooCookies;
  localization: CookidooLocalization;
}

/**
 * The only methods home-auth ever calls. The real connector also accepts writes with the same
 * secret: read-only is guaranteed here, by never building a call from anything but this list.
 */
export type CookidooMethod =
  | 'search_recipes'
  | 'get_shopping_list_recipes'
  | 'list_custom_recipes'
  | 'get_recipe_details'
  | 'get_custom_recipe';

export interface CookidooCallResult {
  /** Unvalidated: the application maps it into bounded recipes. */
  data: unknown;
  /** Present only when Cookidoo renewed the cookies during the call. */
  refreshedCookies?: CookidooCookies;
}

/** The credentials were refused by Cookidoo (the connector said so explicitly). */
export class CookidooInvalidCredentials extends Error {
  constructor() {
    super('Cookidoo refused the credentials');
    this.name = 'CookidooInvalidCredentials';
  }
}

/** The connector or Cookidoo is unreachable, slow, or answered something unusable. Carries no text from them. */
export class CookidooUnavailable extends Error {
  constructor() {
    super('Cookidoo unavailable');
    this.name = 'CookidooUnavailable';
  }
}

/** The connector answered 401: the session was refused. */
export class CookidooSessionRefused extends Error {
  constructor() {
    super('Cookidoo session refused');
    this.name = 'CookidooSessionRefused';
  }
}

/** Port to the cookidoo-connector container. `enabled` is false when it is not configured. */
export abstract class CookidooConnector {
  abstract readonly enabled: boolean;
  /** Throws CookidooInvalidCredentials or CookidooUnavailable. */
  abstract login(email: string, password: string): Promise<CookidooSession>;
  /** Throws CookidooSessionRefused or CookidooUnavailable. */
  abstract call(
    session: CookidooSession,
    method: CookidooMethod,
    params: Record<string, string | number>,
  ): Promise<CookidooCallResult>;
}
