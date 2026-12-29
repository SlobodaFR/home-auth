import { Injectable, Logger } from '@nestjs/common';
import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { Connection } from '../../domain/connection/connection';
import { ConnectionRepository } from '../../domain/connection/connection.repository';
import {
  GOOGLE_SCOPES,
  GoogleOAuth,
} from '../../domain/connection/google-oauth';
import {
  LinkCookieSealer,
  SecretBox,
} from '../../domain/connection/secret-box';
import { FamilyRepository } from '../../domain/family/family.repository';
import { requireMembership } from '../family/family-guard';
import { ConnectionDisposal } from './connection-disposal';
import { connectionsDisabled } from './connection-errors';
import { secretAad } from './google-token-broker';

export const LINK_COOKIE_MAX_AGE_MS = 10 * 60 * 1000;

export type ConnectionStatusView =
  | 'disconnected'
  | 'connected'
  | 'expired'
  | 'disabled';

@Injectable()
export class ListConnectionsUseCase {
  constructor(
    private readonly families: FamilyRepository,
    private readonly connections: ConnectionRepository,
    private readonly google: GoogleOAuth,
  ) {}

  async execute(
    userId: string,
  ): Promise<{ provider: 'google'; status: ConnectionStatusView }[]> {
    const membership = await requireMembership(this.families, userId);
    if (!this.google.enabled) {
      return [{ provider: 'google', status: 'disabled' }];
    }
    const connection = await this.connections.findByFamily(
      membership.familyId,
      'google',
    );
    return [
      { provider: 'google', status: connection?.status ?? 'disconnected' },
    ];
  }
}

interface LinkCookie {
  jti: string;
  state: string;
  verifier: string;
  userId: string;
  familyId: string;
  exp: number;
}

function isLinkCookie(value: unknown): value is LinkCookie {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const v = value as Record<string, unknown>;
  return (
    typeof v.jti === 'string' &&
    typeof v.state === 'string' &&
    typeof v.verifier === 'string' &&
    typeof v.userId === 'string' &&
    typeof v.familyId === 'string' &&
    typeof v.exp === 'number'
  );
}

const sha256 = (value: string) => createHash('sha256').update(value).digest();

@Injectable()
export class StartGoogleLinkUseCase {
  constructor(
    private readonly families: FamilyRepository,
    private readonly google: GoogleOAuth,
    private readonly sealer: LinkCookieSealer,
  ) {}

  /** The URL to send the browser to, and the sealed cookie value that binds the return to this user and family. */
  async execute(userId: string): Promise<{ url: string; cookie: string }> {
    const membership = await requireMembership(
      this.families,
      userId,
      'owner',
      'adult',
    );
    if (!this.google.enabled) {
      throw connectionsDisabled();
    }
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const cookie = this.sealer.seal({
      jti: randomUUID(),
      state,
      verifier,
      userId,
      familyId: membership.familyId,
      exp: Date.now() + LINK_COOKIE_MAX_AGE_MS,
    } satisfies LinkCookie);
    const url = this.google.authorizationUrl({
      state,
      codeChallenge: sha256(verifier).toString('base64url'),
    });
    return { url, cookie };
  }
}

export interface LinkReturn {
  /** The user of the session sent with the return request, null without a valid one. */
  sessionUserId: string | null;
  cookie: string | undefined;
  code: string | undefined;
  state: string | undefined;
  /** Google's `error` parameter (access_denied...). */
  error: string | undefined;
}

@Injectable()
export class CompleteGoogleLinkUseCase {
  private readonly logger = new Logger(CompleteGoogleLinkUseCase.name);
  /** Cookies already used, until they would have expired: a replayed return is refused. */
  private readonly used = new Map<string, number>();

  constructor(
    private readonly families: FamilyRepository,
    private readonly connections: ConnectionRepository,
    private readonly google: GoogleOAuth,
    private readonly sealer: LinkCookieSealer,
    private readonly secretBox: SecretBox,
  ) {}

  /**
   * 'ok' only when everything holds; any failure writes nothing, so a previous connection stays.
   * The session, the family and the role are read again here, and again just before writing.
   */
  async execute(input: LinkReturn): Promise<'ok' | 'failed'> {
    const failure = (reason: string): 'failed' => {
      this.logger.warn(`Google link failed (${reason})`);
      return 'failed';
    };
    if (input.error || !input.code || !input.state || !input.cookie) {
      return failure('denied_or_incomplete');
    }
    if (!input.sessionUserId) {
      return failure('no_session');
    }
    const payload = this.sealer.unseal(input.cookie);
    if (!isLinkCookie(payload) || payload.exp <= Date.now()) {
      return failure('bad_cookie');
    }
    this.pruneUsed();
    if (this.used.has(payload.jti)) {
      return failure('replay');
    }
    this.used.set(payload.jti, payload.exp);
    if (!timingSafeEqual(sha256(input.state), sha256(payload.state))) {
      return failure('state');
    }
    if (payload.userId !== input.sessionUserId) {
      return failure('other_user');
    }
    if (!(await this.stillAllowed(payload))) {
      return failure('membership');
    }
    if (!this.google.enabled) {
      return failure('disabled');
    }
    let grant;
    try {
      grant = await this.google.exchangeCode({
        code: input.code,
        codeVerifier: payload.verifier,
      });
    } catch {
      return failure('exchange');
    }
    if (!GOOGLE_SCOPES.every((scope) => grant.scopes.includes(scope))) {
      return failure('missing_scope');
    }
    if (!grant.refreshToken) {
      return failure('no_refresh_token');
    }
    // The exchange took time: the member may have left or been demoted meanwhile.
    if (!(await this.stillAllowed(payload))) {
      return failure('membership');
    }
    const id = randomUUID();
    // The replaced token is not revoked: for the same Google account that could end the grant just
    // obtained too. /confidentialite tells the family to remove a former account's access at Google.
    await this.connections.replace(
      Connection.create({
        id,
        familyId: payload.familyId,
        provider: 'google',
        status: 'connected',
        encryptedSecret: this.secretBox.encrypt(
          grant.refreshToken,
          secretAad(id),
        ),
        createdAt: new Date(),
      }),
    );
    return 'ok';
  }

  private async stillAllowed(payload: LinkCookie): Promise<boolean> {
    const membership = await this.families.findMembership(payload.userId);
    return (
      membership !== null &&
      membership.familyId === payload.familyId &&
      (membership.role === 'owner' || membership.role === 'adult')
    );
  }

  private pruneUsed(): void {
    const now = Date.now();
    for (const [jti, exp] of this.used) {
      if (exp <= now) {
        this.used.delete(jti);
      }
    }
  }
}

@Injectable()
export class UnlinkGoogleUseCase {
  constructor(
    private readonly families: FamilyRepository,
    private readonly connections: ConnectionRepository,
    private readonly disposal: ConnectionDisposal,
    private readonly google: GoogleOAuth,
  ) {}

  /** Revokes at Google (best effort), then deletes. Idempotent. 503 when the provider is off. */
  async execute(userId: string): Promise<void> {
    if (!this.google.enabled) {
      throw connectionsDisabled();
    }
    const membership = await requireMembership(
      this.families,
      userId,
      'owner',
      'adult',
    );
    const connection = await this.connections.findByFamily(
      membership.familyId,
      'google',
    );
    if (!connection) {
      return;
    }
    await this.disposal.revokeAtProvider(connection);
    await this.connections.delete(connection.id);
  }
}
