import { Capability } from './connection';

/** Which capabilities an admin allowed to a client. Empty by default. */
export abstract class ClientConnectionRepository {
  abstract allow(clientId: string, capability: Capability): Promise<void>;
  abstract revoke(clientId: string, capability: Capability): Promise<void>;
  abstract list(clientId: string): Promise<Capability[]>;
  abstract has(clientId: string, capability: Capability): Promise<boolean>;
}
