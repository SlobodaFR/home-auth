/** The provider refused the refresh token for good (revoked, expired, account gone). */
export class ProviderGrantRevoked extends Error {
  constructor() {
    super('Provider grant revoked');
    this.name = 'ProviderGrantRevoked';
  }
}

/** Provider unreachable, slow, or answered something unusable. Carries no provider text. */
export class ProviderUnavailable extends Error {
  constructor() {
    super('Provider unavailable');
    this.name = 'ProviderUnavailable';
  }
}

export interface GoogleTokens {
  accessToken: string;
  expiresInSeconds: number;
  scopes: string[];
}

export interface GoogleGrant extends GoogleTokens {
  refreshToken: string | null;
}

export const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  'https://www.googleapis.com/auth/calendar.events',
] as const;

/** Port to Google's OAuth 2.0 server. `enabled` is false when the provider is not configured. */
export abstract class GoogleOAuth {
  abstract readonly enabled: boolean;
  abstract authorizationUrl(input: {
    state: string;
    codeChallenge: string;
  }): string;
  /** Throws ProviderUnavailable for any failure (bad code included). */
  abstract exchangeCode(input: {
    code: string;
    codeVerifier: string;
  }): Promise<GoogleGrant>;
  /** Throws ProviderGrantRevoked on invalid_grant, ProviderUnavailable otherwise. */
  abstract refresh(refreshToken: string): Promise<GoogleTokens>;
  /** Best effort: never throws. */
  abstract revoke(refreshToken: string): Promise<void>;
}
