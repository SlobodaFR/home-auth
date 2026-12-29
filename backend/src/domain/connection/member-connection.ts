import { ConnectionProvider, ConnectionStatus } from './connection';

export interface MemberConnectionProps {
  id: string;
  userId: string;
  provider: ConnectionProvider;
  status: ConnectionStatus;
  /** AES-256-GCM sealed refresh token. Never leaves the infrastructure and application layers. */
  encryptedSecret: string;
  createdAt: Date;
}

/**
 * A member's own link to an external account, in addition to their family's. It belongs to the
 * membership, not to the person alone: leaving, being removed or the dissolution deletes it. One
 * per member and provider; relinking replaces it with a new id.
 */
export class MemberConnection {
  private constructor(private readonly props: MemberConnectionProps) {}

  static create(props: MemberConnectionProps): MemberConnection {
    return new MemberConnection({ ...props });
  }

  get id(): string {
    return this.props.id;
  }
  get userId(): string {
    return this.props.userId;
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
