export type ConnectionProvider = 'google' | 'cookidoo';
export type ConnectionStatus = 'connected' | 'expired';

/**
 * What a client may be allowed to do through a family's connections. The access token carries every
 * consented scope, so `google-calendar.events` means reading AND writing events: a read-only
 * capability would be a promise nothing enforces. `cookidoo.read` is read-only for real: home-auth
 * only ever calls the connector's reading methods and returns recipes, never the session.
 */
export const CAPABILITIES = [
  'google-calendar.events',
  'cookidoo.read',
] as const;
export type Capability = (typeof CAPABILITIES)[number];

export function isCapability(value: unknown): value is Capability {
  return (CAPABILITIES as readonly unknown[]).includes(value);
}

export interface ConnectionProps {
  id: string;
  familyId: string;
  provider: ConnectionProvider;
  status: ConnectionStatus;
  /** AES-256-GCM sealed refresh token. Never leaves the infrastructure and application layers. */
  encryptedSecret: string;
  createdAt: Date;
}

/** A family's link to an external account. One per family and provider; relinking replaces it with a new id. */
export class Connection {
  private constructor(private readonly props: ConnectionProps) {}

  static create(props: ConnectionProps): Connection {
    return new Connection({ ...props });
  }

  get id(): string {
    return this.props.id;
  }
  get familyId(): string {
    return this.props.familyId;
  }
  get provider(): ConnectionProvider {
    return this.props.provider;
  }
  get status(): ConnectionStatus {
    return this.props.status;
  }
  get encryptedSecret(): string {
    return this.props.encryptedSecret;
  }
  get createdAt(): Date {
    return this.props.createdAt;
  }
}
