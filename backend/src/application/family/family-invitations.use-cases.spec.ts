import {
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Family } from '../../domain/family/family';
import { FamilyInvitation } from '../../domain/family/family-invitation';
import { EmailMessage, EmailSender } from '../../domain/shared/email-sender';
import { User } from '../../domain/user/user';
import { familyHarness } from '../test/family-harness';
import {
  AcceptInvitationUseCase,
  CancelInvitationUseCase,
  DeclineInvitationUseCase,
  InviteMemberUseCase,
} from './family-invitations.use-cases';

async function setup(sender?: EmailSender) {
  const h = await familyHarness();
  const invite = new InviteMemberUseCase(
    h.families,
    h.invitations,
    h.users,
    sender ?? h.emailSender,
    h.config,
  );
  return {
    h,
    invite,
    cancel: new CancelInvitationUseCase(h.families, h.invitations),
    accept: new AcceptInvitationUseCase(
      h.families,
      h.invitations,
      h.viewBuilder,
    ),
    decline: new DeclineInvitationUseCase(h.invitations),
  };
}

const request = (
  email = 'new@example.com',
  role: 'adult' | 'child' = 'child',
) => ({
  email,
  name: 'Nina',
  role,
});

describe('InviteMemberUseCase', () => {
  afterEach(() => vi.restoreAllMocks());

  it('stores a pending invitation of 7 days and returns it', async () => {
    const { invite, h } = await setup();

    const result = await invite.execute('owner', request(' New@Example.com '));

    expect(result).toMatchObject({
      email: 'new@example.com',
      name: 'Nina',
      role: 'child',
    });
    expect(result.expiresAt.getTime() - Date.now()).toBeGreaterThan(
      6.99 * 24 * 3600 * 1000,
    );
    expect(
      await h.invitations.findPendingByFamily('f1', new Date()),
    ).toHaveLength(1);
  });

  it('answers the same whether or not the address has an account, and creates no account', async () => {
    const { invite, h } = await setup();
    const shape = (value: object) =>
      JSON.parse(
        JSON.stringify(value, (key, v: unknown) =>
          ['id', 'expiresAt', 'email'].includes(key) ? '*' : v,
        ),
      ) as object;

    const known = await invite.execute(
      'owner',
      request('outsider@example.com'),
    );
    const unknown = await invite.execute(
      'owner',
      request('nobody@example.com'),
    );

    expect(shape(known)).toEqual(shape(unknown));
    expect(await h.users.findByEmail('nobody@example.com')).toBeNull();
    expect(h.emailSender.sent.map((m) => m.to).sort()).toEqual([
      'nobody@example.com',
      'outsider@example.com',
    ]);
  });

  it('does not wait for the e-mail and only logs its failure, without the address', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const hanging: EmailSender = { send: () => new Promise(() => undefined) };
    const failing: EmailSender = {
      send: () =>
        Promise.reject(new Error('Resend failed for new@example.com')),
    };

    const a = await setup(hanging);
    await expect(a.invite.execute('owner', request())).resolves.toBeDefined();

    const b = await setup(failing);
    await b.invite.execute('owner', request());
    await new Promise(setImmediate);

    expect(error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(error.mock.calls)).not.toContain('new@example.com');
  });

  it('sends an e-mail without token, inviting to sign in with that address, with escaped names', async () => {
    const { invite, h } = await setup();
    await h.families.save(
      Family.create({ id: 'f1', name: 'Les <b>Dupont</b> & fils' }),
    );
    await h.users.save(
      User.create({
        id: 'owner',
        email: 'owner@example.com',
        name: 'Oli<script>alert(1)</script>',
        avatarKey: null,
        isAdmin: false,
        createdAt: new Date(),
      }),
    );

    await invite.execute('owner', {
      email: 'new@example.com',
      name: '"><img src=x onerror=alert(2)>',
      role: 'adult',
    });

    const message: EmailMessage = h.emailSender.sent[0];
    expect(message.to).toBe('new@example.com');
    expect(message.html).toContain('https://auth.sloboda.fr/login');
    expect(message.html).not.toMatch(/token=/);
    expect(message.html).not.toContain('<script>');
    expect(message.html).not.toContain('<img');
    expect(message.html).not.toContain('<b>Dupont');
    expect(message.html).toContain('Les &lt;b&gt;Dupont&lt;/b&gt; &amp; fils');
    expect(message.subject).not.toContain('Dupont');
  });

  it('is reserved to the owner', async () => {
    const { invite } = await setup();
    await expect(invite.execute('adult', request())).rejects.toThrow(
      ForbiddenException,
    );
    await expect(invite.execute('outsider', request())).rejects.toThrow(
      NotFoundException,
    );
  });

  it('refuses the owner role and bad input as 400', async () => {
    const { invite } = await setup();
    await expect(
      invite.execute('owner', { ...request(), role: 'owner' as never }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      invite.execute('owner', request('nope')),
    ).rejects.toMatchObject({
      status: 400,
    });
  });

  it('re-inviting an address replaces the pending invitation', async () => {
    const { invite, h } = await setup();
    const first = await invite.execute(
      'owner',
      request('new@example.com', 'child'),
    );

    const second = await invite.execute(
      'owner',
      request('new@example.com', 'adult'),
    );

    const pending = await h.invitations.findPendingByFamily('f1', new Date());
    expect(pending.map((p) => p.id)).toEqual([second.id]);
    expect((await h.invitations.findById(first.id))?.status).toBe('cancelled');
  });

  it('allows 10 pending invitations, the 11th is a 409, a replacement is still fine', async () => {
    const { invite } = await setup();
    for (let i = 0; i < 10; i++) {
      await invite.execute('owner', request(`p${i.toString()}@example.com`));
    }

    await expect(
      invite.execute('owner', request('p10@example.com')),
    ).rejects.toThrow(ConflictException);
    await expect(
      invite.execute('owner', request('p3@example.com')),
    ).resolves.toBeDefined();
  });

  it('allows 20 sends a day per family, replacements and cancellations included', async () => {
    const { invite, h, cancel } = await setup();
    for (let i = 0; i < 20; i++) {
      const sent = await invite.execute('owner', request('same@example.com'));
      if (i % 2 === 0) {
        await cancel.execute('owner', sent.id);
      }
    }

    await expect(
      invite.execute('owner', request('same@example.com')),
    ).rejects.toMatchObject({ status: 429 });
    expect(h.emailSender.sent).toHaveLength(20);
  });

  it('counts the daily limit per family and forgets sends older than a day', async () => {
    const { invite, h } = await setup();
    for (let i = 0; i < 20; i++) {
      await h.invitations.replacePending(
        FamilyInvitation.issue({
          id: `old-${i.toString()}`,
          familyId: 'f1',
          email: `o${i.toString()}@example.com`,
          name: 'Old',
          role: 'child',
          invitedByUserId: 'owner',
          now: new Date(Date.now() - 25 * 3600 * 1000),
        }),
      );
      await h.invitations.cancel(`old-${i.toString()}`, 'f1');
    }
    await expect(
      invite.execute('owner', request('fresh@example.com')),
    ).resolves.toBeDefined();
  });
});

describe('CancelInvitationUseCase', () => {
  it('lets the owner cancel a pending invitation of the family', async () => {
    const { invite, cancel, h } = await setup();
    const { id } = await invite.execute('owner', request());

    await cancel.execute('owner', id);

    expect((await h.invitations.findById(id))?.status).toBe('cancelled');
  });

  it('answers 404 for unknown, already resolved or foreign invitations, 403 for non-owners', async () => {
    const { invite, cancel, h } = await setup();
    const { id } = await invite.execute('owner', request());
    await h.families.createWithOwner(
      Family.create({ id: 'f2', name: 'Autres' }),
      'outsider',
    );

    await expect(cancel.execute('outsider', id)).rejects.toThrow(
      NotFoundException,
    );
    await expect(cancel.execute('owner', 'ghost')).rejects.toThrow(
      NotFoundException,
    );
    await expect(cancel.execute('adult', id)).rejects.toThrow(
      ForbiddenException,
    );
    await cancel.execute('owner', id);
    await expect(cancel.execute('owner', id)).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('AcceptInvitationUseCase', () => {
  const asOutsider = { id: 'outsider', email: 'outsider@example.com' };

  async function invited(
    h: Awaited<ReturnType<typeof familyHarness>>,
    id = 'inv-1',
    familyId = 'f1',
  ) {
    await h.invitations.replacePending(
      FamilyInvitation.issue({
        id,
        familyId,
        email: 'outsider@example.com',
        name: 'Other name',
        role: 'adult',
        invitedByUserId: 'owner',
      }),
    );
  }

  it('adds the invited user with the invited role, keeps their name, and answers the family', async () => {
    const { accept, h } = await setup();
    await invited(h);

    const view = await accept.execute(asOutsider, 'inv-1');

    expect(view.myRole).toBe('adult');
    expect(view.members.map((m) => m.userId)).toContain('outsider');
    expect((await h.users.findById('outsider'))?.name).toBe('Xavier');
    expect(await h.clientAccess.hasAccess('outsider', 'app')).toBe(true);
  });

  it('is single use: a second click is a 404 and adds nothing twice', async () => {
    const { accept, h } = await setup();
    await invited(h);
    await accept.execute(asOutsider, 'inv-1');

    await expect(accept.execute(asOutsider, 'inv-1')).rejects.toThrow(
      NotFoundException,
    );
    expect(
      (await h.families.findMembers('f1')).filter(
        (m) => m.userId === 'outsider',
      ),
    ).toHaveLength(1);
  });

  it('two simultaneous clicks give one membership', async () => {
    const { accept, h } = await setup();
    await invited(h);

    const results = await Promise.allSettled([
      accept.execute(asOutsider, 'inv-1'),
      accept.execute(asOutsider, 'inv-1'),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(
      (await h.families.findAllMembers()).filter(
        (m) => m.userId === 'outsider',
      ),
    ).toHaveLength(1);
  });

  it('two invitations from two families give one membership, and the other stays pending', async () => {
    const { accept, h } = await setup();
    await h.families.createWithOwner(
      Family.create({ id: 'f2', name: 'Autres' }),
      'child2',
    );
    await invited(h, 'inv-1', 'f1');
    await invited(h, 'inv-2', 'f2');

    await accept.execute(asOutsider, 'inv-1');

    await expect(accept.execute(asOutsider, 'inv-2')).rejects.toThrow(
      ConflictException,
    );
    expect((await h.invitations.findById('inv-2'))?.status).toBe('pending');
    expect((await h.families.findMembership('outsider'))?.familyId).toBe('f1');
  });

  it('answers 409 to someone who already has a family, without consuming the invitation', async () => {
    const { accept, h } = await setup();
    await h.invitations.replacePending(
      FamilyInvitation.issue({
        id: 'inv-3',
        familyId: 'f1',
        email: 'adult@example.com',
        name: 'A',
        role: 'child',
        invitedByUserId: 'owner',
      }),
    );

    await expect(
      accept.execute({ id: 'adult', email: 'adult@example.com' }, 'inv-3'),
    ).rejects.toThrow(ConflictException);
    expect((await h.invitations.findById('inv-3'))?.status).toBe('pending');
  });

  it('answers 404 when the session address is not the invited one, as for an unknown id', async () => {
    const { accept, h } = await setup();
    await invited(h);

    await expect(
      accept.execute({ id: 'child', email: 'child@example.com' }, 'inv-1'),
    ).rejects.toThrow(NotFoundException);
    await expect(accept.execute(asOutsider, 'ghost')).rejects.toThrow(
      NotFoundException,
    );
    expect(await h.families.findMembership('outsider')).toBeNull();
  });

  it('refuses a cancelled or expired invitation as a 404', async () => {
    const { accept, h } = await setup();
    await invited(h);
    await h.invitations.cancel('inv-1', 'f1');
    await h.invitations.replacePending(
      FamilyInvitation.issue({
        id: 'old',
        familyId: 'f1',
        email: 'outsider@example.com',
        name: 'X',
        role: 'adult',
        invitedByUserId: 'owner',
        now: new Date(Date.now() - 8 * 24 * 3600 * 1000),
      }),
    );

    await expect(accept.execute(asOutsider, 'inv-1')).rejects.toThrow(
      NotFoundException,
    );
    await expect(accept.execute(asOutsider, 'old')).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('DeclineInvitationUseCase', () => {
  it('declines for the invited address only, once', async () => {
    const { decline, h } = await setup();
    await h.invitations.replacePending(
      FamilyInvitation.issue({
        id: 'inv-1',
        familyId: 'f1',
        email: 'outsider@example.com',
        name: 'X',
        role: 'adult',
        invitedByUserId: 'owner',
      }),
    );
    const me = { id: 'outsider', email: 'outsider@example.com' };

    await expect(
      decline.execute({ id: 'child', email: 'child@example.com' }, 'inv-1'),
    ).rejects.toThrow(NotFoundException);
    await decline.execute(me, 'inv-1');

    expect((await h.invitations.findById('inv-1'))?.status).toBe('declined');
    await expect(decline.execute(me, 'inv-1')).rejects.toThrow(
      NotFoundException,
    );
    expect(await h.families.findMembership('outsider')).toBeNull();
  });
});
