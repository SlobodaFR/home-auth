import { randomUUID } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  FamilyInvitation,
  INVITATION_SEND_WINDOW_MS,
  MAX_INVITATIONS_PER_DAY,
  MAX_PENDING_INVITATIONS,
} from '../../domain/family/family-invitation';
import { FamilyInvitationRepository } from '../../domain/family/family-invitation.repository';
import { FamilyRepository } from '../../domain/family/family.repository';
import { EmailSender } from '../../domain/shared/email-sender';
import { UserRepository } from '../../domain/user/user.repository';
import { buildFamilyInvitationEmailHtml } from '../../infrastructure/email/templates/family-invitation-email.template';
import { deliverInBackground } from '../shared/deliver-in-background';
import { requireMembership } from './family-guard';
import { SessionIdentity } from './get-my-family.use-case';
import {
  FamilyView,
  FamilyViewBuilder,
  PendingInvitationView,
} from './family-view';

export interface InviteMemberInput {
  email: string;
  name: string;
  role: 'adult' | 'child';
}

@Injectable()
export class InviteMemberUseCase {
  private readonly logger = new Logger(InviteMemberUseCase.name);

  constructor(
    private readonly families: FamilyRepository,
    private readonly invitations: FamilyInvitationRepository,
    private readonly users: UserRepository,
    private readonly emailSender: EmailSender,
    private readonly config: ConfigService,
  ) {}

  /**
   * Same work, same answer, whether or not the address has an account: no user lookup at all.
   * The e-mail is not awaited and carries no token (the invitee signs in the usual way).
   */
  async execute(
    userId: string,
    input: InviteMemberInput,
  ): Promise<PendingInvitationView> {
    const membership = await requireMembership(this.families, userId, 'owner');
    const family = await this.families.findById(membership.familyId);
    if (!family) {
      throw new NotFoundException();
    }
    const now = new Date();
    let invitation: FamilyInvitation;
    try {
      invitation = FamilyInvitation.issue({
        id: randomUUID(),
        familyId: family.id,
        email: input.email,
        name: input.name,
        role: input.role,
        invitedByUserId: userId,
        now,
      });
    } catch (error: unknown) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'Invalid invitation',
      );
    }

    const pending = await this.invitations.findPendingByFamily(family.id, now);
    const replacing = pending.some((item) => item.email === invitation.email);
    if (!replacing && pending.length >= MAX_PENDING_INVITATIONS) {
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        code: 'TOO_MANY_PENDING_INVITATIONS',
        message: `Déjà ${MAX_PENDING_INVITATIONS.toString()} invitations en attente : annule-en une d'abord.`,
      });
    }
    const sentToday = await this.invitations.countCreatedSince(
      family.id,
      new Date(now.getTime() - INVITATION_SEND_WINDOW_MS),
    );
    if (sentToday >= MAX_INVITATIONS_PER_DAY) {
      throw new HttpException(
        {
          statusCode: 429,
          error: 'Too Many Requests',
          code: 'INVITATION_DAILY_LIMIT',
          message: "Trop d'invitations aujourd'hui : réessaie demain.",
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    await this.invitations.replacePending(invitation);

    const inviter = await this.users.findById(userId);
    const authBaseUrl = this.config
      .get<string>('AUTH_BASE_URL', 'http://localhost:3000')
      .replace(/\/$/, '');
    deliverInBackground(
      this.emailSender,
      {
        to: invitation.email,
        subject: 'Invitation à rejoindre une famille',
        html: buildFamilyInvitationEmailHtml({
          inviterName: inviter?.name ?? '',
          familyName: family.name,
          inviteeName: invitation.name,
          loginUrl: `${authBaseUrl}/login`,
        }),
      },
      this.logger,
      'Family invitation',
    );

    return {
      id: invitation.id,
      email: invitation.email,
      name: invitation.name,
      role: invitation.role,
      expiresAt: invitation.expiresAt,
    };
  }
}

@Injectable()
export class CancelInvitationUseCase {
  constructor(
    private readonly families: FamilyRepository,
    private readonly invitations: FamilyInvitationRepository,
  ) {}

  async execute(userId: string, invitationId: string): Promise<void> {
    const membership = await requireMembership(this.families, userId, 'owner');
    if (!(await this.invitations.cancel(invitationId, membership.familyId))) {
      throw new NotFoundException('No such invitation');
    }
  }
}

/** An invitation is only visible to the address it was sent to: anything else is a plain 404. */
async function findInvitationFor(
  invitations: FamilyInvitationRepository,
  user: SessionIdentity,
  invitationId: string,
  now: Date,
): Promise<FamilyInvitation> {
  const invitation = await invitations.findById(invitationId);
  if (
    !invitation ||
    invitation.email !== user.email.trim().toLowerCase() ||
    !invitation.isPending(now)
  ) {
    throw new NotFoundException('No such invitation');
  }
  return invitation;
}

@Injectable()
export class AcceptInvitationUseCase {
  constructor(
    private readonly families: FamilyRepository,
    private readonly invitations: FamilyInvitationRepository,
    private readonly viewBuilder: FamilyViewBuilder,
  ) {}

  async execute(
    user: SessionIdentity,
    invitationId: string,
  ): Promise<FamilyView> {
    const now = new Date();
    const invitation = await findInvitationFor(
      this.invitations,
      user,
      invitationId,
      now,
    );
    const outcome = await this.invitations.accept(invitation, user.id, now);
    if (outcome === 'already_member') {
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        code: 'ALREADY_IN_FAMILY',
        message: "Tu fais déjà partie d'une famille.",
      });
    }
    if (outcome === 'unavailable') {
      throw new NotFoundException('No such invitation');
    }
    return this.viewBuilder.build(invitation.familyId, invitation.role);
  }
}

@Injectable()
export class DeclineInvitationUseCase {
  constructor(private readonly invitations: FamilyInvitationRepository) {}

  async execute(user: SessionIdentity, invitationId: string): Promise<void> {
    const now = new Date();
    await findInvitationFor(this.invitations, user, invitationId, now);
    if (!(await this.invitations.decline(invitationId, now))) {
      throw new NotFoundException('No such invitation');
    }
  }
}
