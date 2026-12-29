import { ClientAccess } from '../../domain/client-access/client-access';
import { Family } from '../../domain/family/family';
import {
  InMemoryClientAccessRepository,
  InMemoryFamilyRepository,
} from '../test/in-memory-repositories';
import { EffectiveClientAccess } from './effective-client-access';

async function setup() {
  const explicit = new InMemoryClientAccessRepository();
  const families = new InMemoryFamilyRepository();
  await families.createWithOwner(
    Family.create({ id: 'f1', name: 'A' }),
    'owner',
  );
  const access = new EffectiveClientAccess(explicit, families);
  return { explicit, families, access };
}

describe('EffectiveClientAccess', () => {
  it('denies a user with neither a grant nor an attached family', async () => {
    const { access } = await setup();
    expect(await access.resolve('owner', 'app')).toEqual({
      allowed: false,
      family: null,
    });
  });

  it('allows an explicit grant, without family claims', async () => {
    const { access, explicit } = await setup();
    await explicit.grant(
      ClientAccess.create({ userId: 'u9', clientId: 'app' }),
    );
    expect(await access.resolve('u9', 'app')).toEqual({
      allowed: true,
      family: null,
    });
  });

  it('does not count a family that is not attached to this client', async () => {
    const { access, families } = await setup();
    await families.attachClient('f1', 'other');
    expect((await access.resolve('owner', 'app')).allowed).toBe(false);
  });

  it('allows a member of an attached family and reports the family and role', async () => {
    const { access, families } = await setup();
    await families.attachClient('f1', 'app');
    expect(await access.resolve('owner', 'app')).toEqual({
      allowed: true,
      family: { id: 'f1', role: 'owner' },
    });
    expect(await access.hasAccess('owner', 'app')).toBe(true);
  });

  it('reports the family even when an explicit grant exists too', async () => {
    const { access, families, explicit } = await setup();
    await families.attachClient('f1', 'app');
    await explicit.grant(
      ClientAccess.create({ userId: 'owner', clientId: 'app' }),
    );
    expect((await access.resolve('owner', 'app')).family).toEqual({
      id: 'f1',
      role: 'owner',
    });
  });

  describe('listMembers', () => {
    it('keeps the explicit list as is, without families, for an unattached client', async () => {
      const { access, explicit } = await setup();
      await explicit.grant(
        ClientAccess.create({ userId: 'b', clientId: 'app' }),
      );
      await explicit.grant(
        ClientAccess.create({ userId: 'a', clientId: 'app' }),
      );
      expect(await access.listMembers('app')).toEqual({ userIds: ['b', 'a'] });
    });

    it('adds family members once, and lists the families', async () => {
      const { access, explicit, families } = await setup();
      await families.attachClient('f1', 'app');
      await explicit.grant(
        ClientAccess.create({ userId: 'owner', clientId: 'app' }),
      );
      await explicit.grant(
        ClientAccess.create({ userId: 'x', clientId: 'app' }),
      );
      expect(await access.listMembers('app')).toEqual({
        userIds: ['owner', 'x'],
        families: [{ id: 'f1', members: [{ userId: 'owner', role: 'owner' }] }],
      });
    });

    it('lists every attached family separately', async () => {
      const { access, families } = await setup();
      await families.createWithOwner(
        Family.create({ id: 'f2', name: 'B' }),
        'owner2',
      );
      await families.attachClient('f1', 'app');
      await families.attachClient('f2', 'app');
      expect(await access.listMembers('app')).toEqual({
        userIds: ['owner', 'owner2'],
        families: [
          { id: 'f1', members: [{ userId: 'owner', role: 'owner' }] },
          { id: 'f2', members: [{ userId: 'owner2', role: 'owner' }] },
        ],
      });
    });
  });
});
