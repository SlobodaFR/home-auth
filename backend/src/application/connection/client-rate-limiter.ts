import { Injectable } from '@nestjs/common';
import { connectionError } from './connection-errors';

const WINDOW_MS = 60_000;
const LIMIT = 120;

/** 120 calls a minute per client, in memory (single instance). Applied after the credentials check. */
@Injectable()
export class ClientRateLimiter {
  private readonly calls = new Map<string, number[]>();

  check(clientId: string): void {
    const now = Date.now();
    const recent = (this.calls.get(clientId) ?? []).filter(
      (at) => now - at < WINDOW_MS,
    );
    if (recent.length >= LIMIT) {
      this.calls.set(clientId, recent);
      throw connectionError(429, 'RATE_LIMITED', 'Too many requests.');
    }
    recent.push(now);
    this.calls.set(clientId, recent);
  }
}
