import { RefreshToken } from '../../domain/auth/refresh-token';
import { Client } from '../../domain/client/client';
import { ClientAccess } from '../../domain/client-access/client-access';
import { Family } from '../../domain/family/family';
import {
  FakeWebhookNotifier,
  InMemoryClientAccessRepository,
  InMemoryClientRepository,
  InMemoryFamilyRepository,
  InMemoryRefreshTokenRepository,
} from '../test/in-memory-repositories';
import { RefreshTokenRepository } from '../../domain/auth/refresh-token.repository';
import { AccessRevocation } from './access-revocation';
import { EffectiveClientAccess } from './effective-client-access';

async function setup() {
  const clients = new InMemoryClientRepository();
  const explicit = new InMemoryClientAccessRepository();
  const families = new InMemoryFamilyRepository();
  const tokens = new InMemoryRefreshTokenRepository();
  const notifier = new FakeWebhookNotifier();
  for (const id of ['app', 'quiet']) {
    await clients.save(
      Client.create({
        id,
        name: id,
        clientSecretHash: 'hash',
        redirectUris: [`https://${id}.example.com/cb`],
        logoutWebhookUrl: id === 'app' ? 'https://app.example.com/hook' : null,
        webhookSecret: 'whsec',
        createdAt: new Date(),
      }),
    );
  }
  await families.createWithOwner(
    Family.create({ id: 'f1', name: 'A' }),
    'owner',
  );
  const revocation = new AccessRevocation(
    clients,
    tokens,
    notifier,
    new EffectiveClientAccess(explicit, families),
  );
  const token = (userId: string, clientId: string) =>
    tokens.save(
      RefreshToken.issue({
        id: `rt-${userId}-${clientId}`,
        tokenHash: `h-${userId}-${clientId}`,
        userId,
        clientId,
        createdAt: new Date(),
        familyId: `fam-${userId}-${clientId}`,
      }),
    );
  return { revocation, explicit, families, tokens, notifier, token };
}

describe('AccessRevocation.revokeLostAccess', () => {
  it('deletes the refresh tokens, then notifies, for a user left without access', async () => {
    const { revocation, tokens, notifier, token } = await setup();
    await token('owner', 'app');
    await token('owner', 'quiet');
    const order: string[] = [];
    const deleteTokens: RefreshTokenRepository['deleteAllForUserAndClient'] =
      tokens.deleteAllForUserAndClient.bind(tokens);
    vi.spyOn(tokens, 'deleteAllForUserAndClient').mockImplementation(
      async (...args) => {
        order.push('tokens');
        await deleteTokens(...args);
      },
    );
    vi.spyOn(notifier, 'notify').mockImplementation(async () => {
      order.push('webhook');
    });

    await revocation.revokeLostAccess([{ userId: 'owner', clientId: 'app' }]);

    expect(order).toEqual(['tokens', 'webhook']);
    expect(
      (await tokens.findAllForUser('owner')).map((t) => t.clientId),
    ).toEqual(['quiet']);
  });

  it('sends the access_revoked event of that client only', async () => {
    const { revocation, notifier } = await setup();

    await revocation.revokeLostAccess([{ userId: 'owner', clientId: 'app' }]);

    expect(notifier.calls).toEqual([
      {
        url: 'https://app.example.com/hook',
        payload: { userId: 'owner', event: 'access_revoked' },
        secrets: ['whsec'],
      },
    ]);
  });

  it('leaves alone a user who keeps an explicit grant', async () => {
    const { revocation, explicit, tokens, notifier, token } = await setup();
    await explicit.grant(
      ClientAccess.create({ userId: 'owner', clientId: 'app' }),
    );
    await token('owner', 'app');

    await revocation.revokeLostAccess([{ userId: 'owner', clientId: 'app' }]);

    expect(await tokens.findAllForUser('owner')).toHaveLength(1);
    expect(notifier.calls).toEqual([]);
  });

  it('leaves alone a user who still belongs to another attached family', async () => {
    const { revocation, families, notifier } = await setup();
    await families.attachClient('f1', 'app');

    await revocation.revokeLostAccess([{ userId: 'owner', clientId: 'app' }]);

    expect(notifier.calls).toEqual([]);
  });

  it('does not fail nor wait when the delivery fails, and skips unknown clients', async () => {
    const { revocation, notifier } = await setup();
    vi.spyOn(notifier, 'notify').mockRejectedValue(new Error('down'));

    await expect(
      revocation.revokeLostAccess([
        { userId: 'owner', clientId: 'app' },
        { userId: 'owner', clientId: 'ghost' },
      ]),
    ).resolves.toBeUndefined();
  });
});
