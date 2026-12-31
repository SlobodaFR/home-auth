import { RefreshToken } from '../../domain/auth/refresh-token';
import { Client } from '../../domain/client/client';
import { Family } from '../../domain/family/family';
import { FamilyMember } from '../../domain/family/family-member';
import { FamilyRole } from '../../domain/family/family-role';
import { User } from '../../domain/user/user';
import { AccessRevocation } from '../access/access-revocation';
import { EffectiveClientAccess } from '../access/effective-client-access';
import { FamilyViewBuilder } from '../family/family-view';
import {
  FakeConfigService,
  FakeEmailSender,
  FakeWebhookNotifier,
  InMemoryClientAccessRepository,
  InMemoryClientRepository,
  InMemoryFamilyRepository,
  InMemoryRefreshTokenRepository,
  InMemoryUserRepository,
} from './in-memory-repositories';

/**
 * Family "f1" (Dupont) with an owner, an adult and a child, one outsider, and two clients:
 * "app" (attached to f1, with a webhook) and "other" (not attached).
 */
export async function familyHarness() {
  const users = new InMemoryUserRepository();
  const clients = new InMemoryClientRepository();
  const explicitAccess = new InMemoryClientAccessRepository();
  const families = new InMemoryFamilyRepository();
  const refreshTokens = new InMemoryRefreshTokenRepository();
  const notifier = new FakeWebhookNotifier();
  const emailSender = new FakeEmailSender();
  const config = new FakeConfigService({
    AUTH_BASE_URL: 'https://auth.sloboda.fr',
  }) as never;
  const clientAccess = new EffectiveClientAccess(explicitAccess, families);
  const revocation = new AccessRevocation(
    clients,
    refreshTokens,
    notifier,
    clientAccess,
  );
  const viewBuilder = new FamilyViewBuilder(families, users, clients);

  const addUser = (id: string, name: string) =>
    users.save(
      User.create({
        id,
        email: `${id}@example.com`,
        name,
        avatarKey: null,
        isAdmin: false,
        createdAt: new Date(),
      }),
    );
  for (const [id, name] of [
    ['owner', 'Olivia'],
    ['adult', 'Adam'],
    ['child', 'Chloé'],
    ['outsider', 'Xavier'],
  ] as const) {
    await addUser(id, name);
  }
  await families.createWithOwner(
    Family.create({ id: 'f1', name: 'Les Dupont' }),
    'owner',
  );
  const addMember = (userId: string, role: FamilyRole) =>
    families.members.push(
      FamilyMember.create({ familyId: 'f1', userId, role }),
    );
  addMember('adult', 'adult');
  addMember('child', 'child');
  /** A shared device (a tablet on the wall) in the family f1. */
  const addScreen = async (userId = 'tablet') => {
    await addUser(userId, 'Tablette');
    addMember(userId, 'screen');
  };
  for (const [id, webhook] of [
    ['app', 'https://app.example.com/hook'],
    ['other', null],
  ] as const) {
    await clients.save(
      Client.create({
        id,
        name: id === 'app' ? 'Mon appli' : 'Autre',
        clientSecretHash: 'hash',
        redirectUris: [`https://${id}.example.com/cb?x=1`],
        logoutWebhookUrl: webhook,
        webhookSecret: 'whsec',
        createdAt: new Date(),
      }),
    );
  }
  await families.attachClient('f1', 'app');

  const issueRefresh = (userId: string, clientId: string) =>
    refreshTokens.save(
      RefreshToken.issue({
        id: `rt-${userId}-${clientId}`,
        tokenHash: `h-${userId}-${clientId}`,
        userId,
        clientId,
        createdAt: new Date(),
        familyId: `fam-${userId}-${clientId}`,
      }),
    );

  return {
    users,
    clients,
    explicitAccess,
    families,
    refreshTokens,
    notifier,
    emailSender,
    config,
    clientAccess,
    revocation,
    viewBuilder,
    addUser,
    addScreen,
    issueRefresh,
  };
}

export type FamilyHarness = Awaited<ReturnType<typeof familyHarness>>;
