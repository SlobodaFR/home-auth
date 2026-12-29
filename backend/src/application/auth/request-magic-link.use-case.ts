import { randomBytes, randomUUID } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  LINK_BUDGET_WINDOW_MS,
  MagicLinkToken,
} from '../../domain/auth/magic-link-token';
import { MagicLinkTokenRepository } from '../../domain/auth/magic-link-token.repository';
import { FamilyInvitationRepository } from '../../domain/family/family-invitation.repository';
import { EmailSender } from '../../domain/shared/email-sender';
import { hashToken } from '../../domain/shared/hash';
import { pseudonymize } from '../../domain/shared/pseudonymize';
import { Telemetry } from '../../domain/shared/telemetry';
import { User } from '../../domain/user/user';
import { UserRepository } from '../../domain/user/user.repository';
import { buildMagicLinkEmailHtml } from '../../infrastructure/email/templates/magic-link-email.template';
import { deliverInBackground } from '../shared/deliver-in-background';

/**
 * Per-email cap on sent links. It protects the user's mailbox and the email
 * quota; abuse from a single source is handled by the HTTP rate limit. Over
 * budget the request is silently ignored (same 204 as an unknown email), so an
 * attacker cannot turn it into a visible lockout of the victim.
 */
const MAX_LINKS_PER_EMAIL = 10;

@Injectable()
export class RequestMagicLinkUseCase {
  private readonly logger = new Logger(RequestMagicLinkUseCase.name);

  constructor(
    private readonly userRepository: UserRepository,
    private readonly magicLinkTokenRepository: MagicLinkTokenRepository,
    private readonly emailSender: EmailSender,
    private readonly config: ConfigService,
    private readonly telemetry: Telemetry,
    private readonly familyInvitationRepository: FamilyInvitationRepository,
  ) {}

  async execute(rawEmail: string, redirect?: string): Promise<void> {
    const email = rawEmail.trim().toLowerCase();
    let user = await this.userRepository.findByEmail(email);
    if (!user) {
      user = await this.bootstrapAdminIfEligible(email);
    }
    // An unknown address is served only while a pending invitation vouches for it. The account
    // itself is created when the link is verified (the mailbox is then proven), never here.
    if (!user && !(await this.hasPendingInvitation(email))) {
      this.telemetry.capture({
        name: 'magic_link_requested',
        properties: { outcome: 'unknown' },
      });
      const pid = pseudonymize(
        email,
        this.config.getOrThrow<string>('PSEUDONYM_SECRET'),
      );
      this.logger.log(
        `Magic link requested for unknown email (pid=${pid}); ignoring (no self-signup)`,
      );
      return;
    }
    const recipient = user?.email ?? email;
    const windowStart = new Date(Date.now() - LINK_BUDGET_WINDOW_MS);
    if (
      (await this.magicLinkTokenRepository.countIssuedSince(
        recipient,
        windowStart,
      )) >= MAX_LINKS_PER_EMAIL
    ) {
      this.logger.warn(
        'Magic link budget exhausted for a user; ignoring request',
      );
      this.telemetry.capture(
        {
          name: 'magic_link_requested',
          properties: { outcome: 'budget_exhausted' },
        },
        user?.id,
      );
      return;
    }
    this.telemetry.capture(
      { name: 'magic_link_requested', properties: { outcome: 'sent' } },
      user?.id,
    );
    const rawToken = randomBytes(32).toString('hex');
    const magicLinkToken = MagicLinkToken.issue({
      id: randomUUID(),
      email: recipient,
      tokenHash: hashToken(rawToken),
    });
    await this.magicLinkTokenRepository.save(magicLinkToken);
    const authBaseUrl = this.config.get<string>(
      'AUTH_BASE_URL',
      'http://localhost:3000',
    );
    let link = `${authBaseUrl.replace(/\/$/, '')}/auth/callback?token=${rawToken}`;
    if (redirect?.startsWith('/authorize?')) {
      link += `&redirect=${encodeURIComponent(redirect)}`;
    }
    // Fire-and-forget: waiting for delivery would make known emails answer measurably
    // slower than unknown ones, revealing which accounts exist (#24). A failed delivery is lost;
    // the user asks for a new link.
    deliverInBackground(
      this.emailSender,
      {
        to: recipient,
        subject: 'Votre lien de connexion',
        html: buildMagicLinkEmailHtml(link),
      },
      this.logger,
      'Magic link',
    );
  }

  private async hasPendingInvitation(email: string): Promise<boolean> {
    return (
      (
        await this.familyInvitationRepository.findPendingByEmail(
          email,
          new Date(),
        )
      ).length > 0
    );
  }

  private async bootstrapAdminIfEligible(email: string): Promise<User | null> {
    const adminEmail = this.config
      .get<string>('ADMIN_EMAIL')
      ?.trim()
      .toLowerCase();
    if (!adminEmail || email !== adminEmail) {
      return null;
    }
    if ((await this.userRepository.count()) > 0) {
      return null;
    }

    const admin = User.create({
      id: randomUUID(),
      email,
      name: email.split('@')[0] ?? email,
      avatarKey: null,
      isAdmin: true,
      createdAt: new Date(),
    });
    await this.userRepository.save(admin);
    return admin;
  }
}
