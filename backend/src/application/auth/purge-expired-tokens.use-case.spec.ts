import { AuthorizationCode } from '../../domain/auth/authorization-code';
import {
  LINK_BUDGET_WINDOW_MS,
  MagicLinkToken,
} from '../../domain/auth/magic-link-token';
import { RefreshToken } from '../../domain/auth/refresh-token';
import { FamilyInvitation } from '../../domain/family/family-invitation';
import {
  InMemoryAuthorizationCodeRepository,
  InMemoryFamilyInvitationRepository,
  InMemoryFamilyRepository,
  InMemoryMagicLinkTokenRepository,
  InMemoryRefreshTokenRepository,
} from '../test/in-memory-repositories';
import {
  AUTHORIZATION_CODE_RETENTION_MS,
  MAGIC_LINK_RETENTION_MS,
  PurgeExpiredTokensUseCase,
} from './purge-expired-tokens.use-case';

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const NOW = new Date('2026-11-11T12:00:00Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);

function createUseCase() {
  const magicLinks = new InMemoryMagicLinkTokenRepository();
  const codes = new InMemoryAuthorizationCodeRepository();
  const refreshTokens = new InMemoryRefreshTokenRepository();
  const familyInvitations = new InMemoryFamilyInvitationRepository(
    new InMemoryFamilyRepository(),
  );
  const useCase = new PurgeExpiredTokensUseCase(
    magicLinks,
    codes,
    refreshTokens,
    familyInvitations,
  );
  return { useCase, magicLinks, codes, refreshTokens, familyInvitations };
}

const link = (id: string, issuedAt: Date) =>
  MagicLinkToken.issue({ id, email: 'a@b.c', tokenHash: `h-${id}`, issuedAt });
const code = (codeHash: string, issuedAt: Date) =>
  AuthorizationCode.issue({
    codeHash,
    userId: 'u',
    clientId: 'c',
    redirectUri: 'https://c/cb',
    issuedAt,
  });
const refresh = (id: string, createdAt: Date) =>
  RefreshToken.issue({
    id,
    tokenHash: `r-${id}`,
    userId: 'u',
    clientId: 'c',
    createdAt,
  });

describe('PurgeExpiredTokensUseCase', () => {
  it('keeps magic links at least as long as the per-email budget window', () => {
    expect(MAGIC_LINK_RETENTION_MS).toBeGreaterThanOrEqual(
      LINK_BUDGET_WINDOW_MS,
    );
  });

  it('deletes tokens past their retention and keeps the others', async () => {
    const { useCase, magicLinks, codes, refreshTokens } = createUseCase();
    await magicLinks.save(link('old', ago(8 * DAY)));
    await magicLinks.save(link('recent', ago(2 * DAY)));
    await codes.save(code('old', ago(2 * DAY)));
    await codes.save(code('recent', ago(MINUTE)));
    await refreshTokens.save(refresh('expired', ago(31 * DAY)));
    await refreshTokens.save(refresh('valid', ago(DAY)));

    const result = await useCase.execute(NOW);

    expect(result).toEqual({
      magicLinks: 1,
      authorizationCodes: 1,
      refreshTokens: 1,
      familyInvitations: 0,
    });
    expect(await magicLinks.findByTokenHash('h-old')).toBeNull();
    expect(await magicLinks.findByTokenHash('h-recent')).not.toBeNull();
    expect(await codes.findByCodeHash('old')).toBeNull();
    expect(await codes.findByCodeHash('recent')).not.toBeNull();
    expect(await refreshTokens.findByTokenHash('r-expired')).toBeNull();
    expect(await refreshTokens.findByTokenHash('r-valid')).not.toBeNull();
  });

  it('keeps an expired magic link still inside the budget window', async () => {
    const { useCase, magicLinks } = createUseCase();
    await magicLinks.save(link('fifty-min', ago(50 * MINUTE)));

    await useCase.execute(NOW);

    expect(
      await magicLinks.countIssuedSince('a@b.c', ago(LINK_BUDGET_WINDOW_MS)),
    ).toBe(1);
  });

  it('applies the documented retentions', () => {
    expect(MAGIC_LINK_RETENTION_MS).toBe(7 * DAY);
    expect(AUTHORIZATION_CODE_RETENTION_MS).toBe(DAY);
  });

  it('deletes refresh tokens rotated more than 24 h ago (PC1)', async () => {
    const { useCase, refreshTokens } = createUseCase();
    await refreshTokens.save(refresh('rotated-old', ago(2 * DAY)));
    await refreshTokens.save(refresh('rotated-recent', ago(2 * DAY)));
    await refreshTokens.save(refresh('current', ago(2 * DAY)));
    await refreshTokens.markRotated('rotated-old', ago(DAY + MINUTE));
    await refreshTokens.markRotated('rotated-recent', ago(DAY - MINUTE));

    const result = await useCase.execute(NOW);

    expect(result.refreshTokens).toBe(1);
    expect(await refreshTokens.findByTokenHash('r-rotated-old')).toBeNull();
    expect(
      await refreshTokens.findByTokenHash('r-rotated-recent'),
    ).not.toBeNull();
    expect(await refreshTokens.findByTokenHash('r-current')).not.toBeNull();
  });

  it('purges the reuse markers with the rows that carry them (PC1, PC2)', async () => {
    const { useCase, codes, refreshTokens } = createUseCase();
    await refreshTokens.save(refresh('grace-spent', ago(2 * DAY)));
    await refreshTokens.markRotated('grace-spent', ago(DAY + 2 * MINUTE));
    await refreshTokens.claimGrace('grace-spent', ago(DAY + MINUTE));
    await codes.save(code('reused', ago(2 * DAY)));
    await codes.markReused('reused', ago(2 * DAY));
    await codes.save(code('reused-recent', ago(MINUTE)));
    await codes.markReused('reused-recent', ago(MINUTE));

    const result = await useCase.execute(NOW);

    expect(result).toMatchObject({ authorizationCodes: 1, refreshTokens: 1 });
    expect(await refreshTokens.findByTokenHash('r-grace-spent')).toBeNull();
    expect(await codes.findByCodeHash('reused')).toBeNull();
    expect((await codes.findByCodeHash('reused-recent'))?.reusedAt).toEqual(
      ago(MINUTE),
    );
  });
  describe('family invitations', () => {
    const invitation = (
      id: string,
      createdAt: Date,
      status?: 'accepted' | 'declined' | 'cancelled',
    ) => {
      const issued = FamilyInvitation.issue({
        id,
        familyId: 'f1',
        email: `${id}@example.com`,
        name: id,
        role: 'child',
        invitedByUserId: 'owner',
        now: createdAt,
      });
      return status
        ? FamilyInvitation.fromPersistence({ ...issued.toProps(), status })
        : issued;
    };

    it('deletes expired, accepted, declined and cancelled ones, once past the daily sending window', async () => {
      const { useCase, familyInvitations } = createUseCase();
      await familyInvitations.replacePending(
        invitation('expired', ago(9 * DAY)),
      );
      await familyInvitations.replacePending(
        invitation('accepted', ago(2 * DAY), 'accepted'),
      );
      await familyInvitations.replacePending(
        invitation('declined', ago(2 * DAY), 'declined'),
      );
      await familyInvitations.replacePending(
        invitation('cancelled', ago(2 * DAY), 'cancelled'),
      );

      const result = await useCase.execute(NOW);

      expect(result.familyInvitations).toBe(4);
      expect(familyInvitations.invitations.size).toBe(0);
    });

    it('keeps pending ones, and resolved ones still counted by the daily limit', async () => {
      const { useCase, familyInvitations } = createUseCase();
      await familyInvitations.replacePending(
        invitation('pending', ago(2 * DAY)),
      );
      await familyInvitations.replacePending(
        invitation('declined-today', ago(MINUTE), 'declined'),
      );

      const result = await useCase.execute(NOW);

      expect(result.familyInvitations).toBe(0);
      expect(familyInvitations.invitations.size).toBe(2);
    });
  });
});
