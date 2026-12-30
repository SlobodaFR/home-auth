import { Injectable, Logger } from '@nestjs/common';
import { Connection } from '../../domain/connection/connection';
import { ConnectionRepository } from '../../domain/connection/connection.repository';
import {
  CookidooConnector,
  CookidooInvalidCredentials,
  CookidooMethod,
  CookidooSessionRefused,
  CookidooUnavailable,
} from '../../domain/connection/cookidoo-connector';
import { SecretBox } from '../../domain/connection/secret-box';
import {
  connectionExpired,
  notConnected,
  providerUnavailable,
} from './connection-errors';
import {
  CookidooSecret,
  openCookidooSecret,
  sealCookidooSecret,
  sessionOf,
} from './cookidoo-secret';
import { KeyedQueue, QueueFull } from './keyed-queue';

/** Calls waiting behind the one running, per connection. */
const MAX_WAITING_CALLS = 5;
/** Logins waiting behind the one running, per family. */
const MAX_WAITING_LOGINS = 2;
/** After a reconnection that failed or did no good: no new one for this long. */
const RECONNECT_PAUSE_MS = 10 * 60 * 1000;

/**
 * Reads Cookidoo for a family, one call at a time per connection (Cookidoo may renew the cookies
 * on every read, and the next call must start from the renewed ones). On a refused session it logs
 * in again ONCE with the password kept, then retries once. A wrong password at that point expires
 * the connection and erases the password: no more attempt until a parent links again, so the
 * account is never locked by retries. Everything held here is in memory: a restart clears it.
 * Nothing from the connector (text, status) is returned or logged.
 */
@Injectable()
export class CookidooBroker {
  private readonly logger = new Logger(CookidooBroker.name);
  private readonly calls = new KeyedQueue();
  private readonly logins = new KeyedQueue();
  /** connection id -> time before which no reconnection is attempted. */
  private readonly paused = new Map<string, number>();

  constructor(
    private readonly connections: ConnectionRepository,
    private readonly connector: CookidooConnector,
    private readonly secretBox: SecretBox,
  ) {}

  /** One login at a time per family: the link route and the reconnection share it. QueueFull when too many wait. */
  withLoginLock<T>(familyId: string, task: () => Promise<T>): Promise<T> {
    return this.logins.run(familyId, task, MAX_WAITING_LOGINS);
  }

  /** Drops what is held in memory for a connection that goes away. */
  forget(connectionId: string): void {
    this.paused.delete(connectionId);
  }

  /** The raw `data` of a read-only method; throws HttpExceptions with the contract's codes. */
  async call(
    connection: Connection,
    method: CookidooMethod,
    params: Record<string, string | number>,
  ): Promise<unknown> {
    try {
      return await this.calls.run(
        connection.id,
        () => this.callNow(connection, method, params),
        MAX_WAITING_CALLS,
      );
    } catch (error) {
      if (error instanceof QueueFull) {
        throw providerUnavailable();
      }
      throw error;
    }
  }

  private async callNow(
    started: Connection,
    method: CookidooMethod,
    params: Record<string, string | number>,
  ): Promise<unknown> {
    const current = await this.live(started);
    const secret = this.open(current);
    try {
      return await this.read(current, secret, method, params);
    } catch (error) {
      if (!(error instanceof CookidooSessionRefused)) {
        throw this.reduce(error);
      }
    }
    return this.reconnectAndRetry(current, secret, method, params);
  }

  /** The connection as it is now: it may have been replaced or deleted while this call waited. */
  private async live(started: Connection): Promise<Connection> {
    const current = await this.connections.findById(started.id);
    if (!current) {
      throw await this.goneError(started);
    }
    if (current.status === 'expired') {
      throw connectionExpired();
    }
    return current;
  }

  private open(connection: Connection): CookidooSecret {
    try {
      return openCookidooSecret(
        this.secretBox,
        connection.id,
        connection.encryptedSecret,
      );
    } catch {
      throw providerUnavailable();
    }
  }

  /** One connector call, then the renewed cookies saved while the next call still waits. */
  private async read(
    connection: Connection,
    secret: CookidooSecret,
    method: CookidooMethod,
    params: Record<string, string | number>,
  ): Promise<unknown> {
    const result = await this.connector.call(sessionOf(secret), method, params);
    if (result.refreshedCookies) {
      await this.store(connection, {
        ...secret,
        cookies: result.refreshedCookies,
      });
    }
    return result.data;
  }

  private async reconnectAndRetry(
    connection: Connection,
    secret: CookidooSecret,
    method: CookidooMethod,
    params: Record<string, string | number>,
  ): Promise<unknown> {
    const until = this.paused.get(connection.id) ?? 0;
    if (until > Date.now()) {
      throw providerUnavailable();
    }
    if (secret.password === null) {
      // Nothing to reconnect with: the same state as a connection that expired.
      throw connectionExpired();
    }
    const password = secret.password;
    let renewed: CookidooSecret;
    try {
      renewed = await this.withLoginLock(connection.familyId, async () => {
        const fresh = await this.live(connection);
        const session = await this.connector.login(secret.email, password);
        const next = { ...secret, ...session };
        await this.store(fresh, next);
        return next;
      });
    } catch (error) {
      if (error instanceof CookidooInvalidCredentials) {
        await this.expire(connection, secret);
      }
      if (error instanceof QueueFull || error instanceof CookidooUnavailable) {
        this.pause(connection.id);
      }
      throw this.reduce(error);
    }
    try {
      return await this.read(connection, renewed, method, params);
    } catch (error) {
      // Refused again: the reconnection did nothing. Leave it alone for a while.
      if (error instanceof CookidooSessionRefused) {
        this.pause(connection.id);
      }
      throw this.reduce(error);
    }
  }

  /** Wrong password at reconnection: expired, password erased, only if it is still this connection and `connected`. */
  private async expire(
    connection: Connection,
    secret: CookidooSecret,
  ): Promise<never> {
    const erased = sealCookidooSecret(this.secretBox, connection.id, {
      ...secret,
      password: null,
    });
    if (!(await this.connections.markExpired(connection.id, erased))) {
      throw await this.goneError(connection);
    }
    this.logger.warn('Cookidoo connection expired (password refused)');
    throw connectionExpired();
  }

  /** Saves cookies only if the connection still has this id and is connected. */
  private async store(
    connection: Connection,
    secret: CookidooSecret,
  ): Promise<void> {
    const sealed = sealCookidooSecret(this.secretBox, connection.id, secret);
    if (!(await this.connections.updateSecret(connection.id, sealed))) {
      throw await this.goneError(connection);
    }
  }

  private pause(connectionId: string): void {
    this.paused.set(connectionId, Date.now() + RECONNECT_PAUSE_MS);
  }

  /** The connection this call started with is gone: 502 when a newer one exists (retry picks it up), else 404. */
  private async goneError(gone: Connection) {
    const newer = await this.connections.findByFamily(
      gone.familyId,
      gone.provider,
    );
    return newer ? providerUnavailable() : notConnected();
  }

  /** Our own errors pass; whatever the connector layer threw becomes a plain 502. */
  private reduce(error: unknown): unknown {
    if (
      error instanceof CookidooUnavailable ||
      error instanceof CookidooSessionRefused ||
      error instanceof QueueFull
    ) {
      return providerUnavailable();
    }
    return error;
  }
}
