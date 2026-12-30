import {
  CookidooCallResult,
  CookidooConnector,
  CookidooCookies,
  CookidooInvalidCredentials,
  CookidooLocalization,
  CookidooMethod,
  CookidooSession,
  CookidooSessionRefused,
  CookidooUnavailable,
} from '../../domain/connection/cookidoo-connector';

const TIMEOUT_MS = 20_000;
/** A whole answer: bigger than any recipe list, small enough to hold in memory. */
const MAX_BODY_CHARS = 1024 * 1024;
const MAX_COOKIES = 100;
/** French accounts only. */
const COUNTRY_CODE = 'fr';
const LANGUAGE = 'fr-FR';

type Fetch = typeof fetch;

/**
 * The cookidoo-connector container over fetch. Every failure is reduced to one of three errors:
 * no body, `message`, `detail`, header or URL ever reaches an error or a log (the texts of the
 * connector can hold what the user typed). Redirects are not followed.
 */
export class HttpCookidooConnector extends CookidooConnector {
  readonly enabled = true;

  constructor(
    private readonly settings: { url: string; secret: string },
    private readonly doFetch: Fetch = fetch,
  ) {
    super();
  }

  async login(email: string, password: string): Promise<CookidooSession> {
    const { status, body } = await this.post('/login', {
      email,
      password,
      countryCode: COUNTRY_CODE,
      language: LANGUAGE,
    });
    if (status !== 200) {
      throw new CookidooUnavailable();
    }
    if (body.status === 'error') {
      // An absent or unknown code is "unavailable": never a verdict on the password.
      throw body.code === 'invalid_credentials'
        ? new CookidooInvalidCredentials()
        : new CookidooUnavailable();
    }
    const cookies = toCookies(body.cookiesJson);
    const localization = toLocalization(body.localization);
    if (body.status !== 'success' || !cookies || !localization) {
      throw new CookidooUnavailable();
    }
    return { cookies, localization };
  }

  async call(
    session: CookidooSession,
    method: CookidooMethod,
    params: Record<string, string | number>,
  ): Promise<CookidooCallResult> {
    const { status, body } = await this.post('/call', {
      cookiesJson: session.cookies,
      localization: session.localization,
      method,
      params,
    });
    if (status === 401) {
      throw new CookidooSessionRefused();
    }
    if (status !== 200 || !('data' in body)) {
      throw new CookidooUnavailable();
    }
    if (body.refreshedCookiesJson === undefined) {
      return { data: body.data };
    }
    const refreshed = toCookies(body.refreshedCookiesJson);
    if (!refreshed) {
      throw new CookidooUnavailable();
    }
    return { data: body.data, refreshedCookies: refreshed };
  }

  private async post(
    path: string,
    json: unknown,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    let response: Response;
    try {
      response = await this.doFetch(`${this.settings.url}${path}`, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Internal-Secret': this.settings.secret,
        },
        body: JSON.stringify(json),
      });
    } catch {
      throw new CookidooUnavailable();
    }
    let text: string;
    try {
      text = await response.text();
    } catch {
      throw new CookidooUnavailable();
    }
    return { status: response.status, body: parseObject(text) };
  }
}

/** Used when the connector is not configured: every route answers 503 before reaching it. */
export class DisabledCookidooConnector extends CookidooConnector {
  readonly enabled = false;
  login(): Promise<CookidooSession> {
    return Promise.reject(new CookidooUnavailable());
  }
  call(): Promise<CookidooCallResult> {
    return Promise.reject(new CookidooUnavailable());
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function toCookies(value: unknown): CookidooCookies | null {
  return Array.isArray(value) &&
    value.length <= MAX_COOKIES &&
    value.every(isRecord)
    ? value
    : null;
}

function toLocalization(value: unknown): CookidooLocalization | null {
  return isRecord(value) &&
    typeof value.countryCode === 'string' &&
    typeof value.language === 'string' &&
    typeof value.url === 'string'
    ? {
        countryCode: value.countryCode,
        language: value.language,
        url: value.url,
      }
    : null;
}
