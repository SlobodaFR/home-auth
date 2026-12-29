import {
  GOOGLE_SCOPES,
  GoogleGrant,
  GoogleOAuth,
  GoogleTokens,
  ProviderGrantRevoked,
  ProviderUnavailable,
} from '../../domain/connection/google-oauth';
import { GoogleEndpoints } from './connections-config';

const TIMEOUT_MS = 10_000;
const MAX_BODY_CHARS = 64 * 1024;
/** Longest access token lifetime we accept from the provider (Google gives about an hour). */
const MAX_EXPIRES_IN_SECONDS = 24 * 3600;

type Fetch = typeof fetch;

interface Settings extends GoogleEndpoints {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

/**
 * Google OAuth 2.0 over fetch. Every failure is reduced to ProviderUnavailable or
 * ProviderGrantRevoked: no response body, header or URL ever reaches an error message or a log.
 * Redirects are not followed (`manual`): the provider endpoints never redirect.
 */
export class HttpGoogleOAuth extends GoogleOAuth {
  readonly enabled = true;

  constructor(
    private readonly settings: Settings,
    private readonly doFetch: Fetch = fetch,
  ) {
    super();
  }

  authorizationUrl(input: { state: string; codeChallenge: string }): string {
    const url = new URL(this.settings.authUrl);
    url.search = new URLSearchParams({
      client_id: this.settings.clientId,
      redirect_uri: this.settings.redirectUri,
      response_type: 'code',
      scope: GOOGLE_SCOPES.join(' '),
      state: input.state,
      code_challenge: input.codeChallenge,
      code_challenge_method: 'S256',
      access_type: 'offline',
      prompt: 'consent select_account',
    }).toString();
    return url.toString();
  }

  async exchangeCode(input: {
    code: string;
    codeVerifier: string;
  }): Promise<GoogleGrant> {
    const { status, body } = await this.post(this.settings.tokenUrl, {
      grant_type: 'authorization_code',
      code: input.code,
      code_verifier: input.codeVerifier,
      redirect_uri: this.settings.redirectUri,
      client_id: this.settings.clientId,
      client_secret: this.settings.clientSecret,
    });
    if (status !== 200) {
      throw new ProviderUnavailable();
    }
    const tokens = parseTokens(body);
    const refreshToken =
      typeof body.refresh_token === 'string' && body.refresh_token
        ? body.refresh_token
        : null;
    return { ...tokens, refreshToken };
  }

  async refresh(refreshToken: string): Promise<GoogleTokens> {
    const { status, body } = await this.post(this.settings.tokenUrl, {
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: this.settings.clientId,
      client_secret: this.settings.clientSecret,
    });
    if (status === 400 && body.error === 'invalid_grant') {
      throw new ProviderGrantRevoked();
    }
    if (status !== 200) {
      throw new ProviderUnavailable();
    }
    return parseTokens(body);
  }

  async revoke(refreshToken: string): Promise<void> {
    try {
      await this.post(this.settings.revokeUrl, { token: refreshToken });
    } catch {
      // Best effort by contract.
    }
  }

  /** form-urlencoded POST; the parsed body is `{}` when it is not a JSON object. */
  private async post(
    url: string,
    form: Record<string, string>,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    let response: Response;
    try {
      response = await this.doFetch(url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: new URLSearchParams(form).toString(),
      });
    } catch {
      throw new ProviderUnavailable();
    }
    let text: string;
    try {
      text = await response.text();
    } catch {
      throw new ProviderUnavailable();
    }
    return { status: response.status, body: parseObject(text) };
  }
}

function parseObject(text: string): Record<string, unknown> {
  if (text.length > MAX_BODY_CHARS) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function parseTokens(body: Record<string, unknown>): GoogleTokens {
  const { access_token, expires_in, scope, token_type } = body;
  if (
    typeof access_token !== 'string' ||
    !access_token ||
    typeof expires_in !== 'number' ||
    !Number.isFinite(expires_in) ||
    expires_in <= 0 ||
    expires_in > MAX_EXPIRES_IN_SECONDS ||
    (token_type !== undefined &&
      (typeof token_type !== 'string' || token_type.toLowerCase() !== 'bearer'))
  ) {
    throw new ProviderUnavailable();
  }
  return {
    accessToken: access_token,
    expiresInSeconds: expires_in,
    scopes: typeof scope === 'string' ? scope.split(' ').filter(Boolean) : [],
  };
}

/** Provider not configured: the use cases answer 503 CONNECTIONS_DISABLED before ever calling it. */
export class DisabledGoogleOAuth extends GoogleOAuth {
  readonly enabled = false;

  authorizationUrl(): string {
    throw new ProviderUnavailable();
  }
  exchangeCode(): Promise<GoogleGrant> {
    return Promise.reject(new ProviderUnavailable());
  }
  refresh(): Promise<GoogleTokens> {
    return Promise.reject(new ProviderUnavailable());
  }
  async revoke(): Promise<void> {
    // nothing to revoke when disabled
  }
}
