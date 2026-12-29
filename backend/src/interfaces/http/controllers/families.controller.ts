import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  AcceptInvitationUseCase,
  CancelInvitationUseCase,
  DeclineInvitationUseCase,
  InviteMemberUseCase,
} from '../../../application/family/family-invitations.use-cases';
import {
  FamilyView,
  PendingInvitationView,
  ReceivedInvitationView,
} from '../../../application/family/family-view';
import { GetMyFamilyUseCase } from '../../../application/family/get-my-family.use-case';
import {
  ChangeMemberRoleUseCase,
  LeaveFamilyUseCase,
  RemoveMemberUseCase,
  RenameFamilyUseCase,
} from '../../../application/family/manage-family.use-cases';
import { CurrentUser } from '../decorators/current-user.decorator';
import {
  ChangeMemberRoleDto,
  InviteMemberDto,
  UpdateFamilyDto,
} from '../dto/family.dto';
import { SameOriginGuard } from '../guards/same-origin.guard';
import { SessionAuthGuard, SessionUser } from '../guards/session-auth.guard';
import { SESSION_SECURITY_SCHEME } from '../session-cookie';

/** The signed-in user's own family. Every route answers about the session's user, never another. */
@ApiTags('Families')
@ApiCookieAuth(SESSION_SECURITY_SCHEME)
@Controller('families')
// SameOriginGuard first: a cross-site request must be refused before any session work.
@UseGuards(SameOriginGuard, SessionAuthGuard)
export class FamiliesController {
  constructor(
    private readonly getMyFamily: GetMyFamilyUseCase,
    private readonly renameFamily: RenameFamilyUseCase,
    private readonly inviteMember: InviteMemberUseCase,
    private readonly cancelInvitation: CancelInvitationUseCase,
    private readonly changeMemberRole: ChangeMemberRoleUseCase,
    private readonly removeMember: RemoveMemberUseCase,
    private readonly leaveFamily: LeaveFamilyUseCase,
    private readonly acceptInvitation: AcceptInvitationUseCase,
    private readonly declineInvitation: DeclineInvitationUseCase,
  ) {}

  @Get('mine')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'My family (or null) and the invitations sent to my address',
  })
  async mine(@CurrentUser() user: SessionUser): Promise<{
    family: FamilyView | null;
    invitations: ReceivedInvitationView[];
  }> {
    return this.getMyFamily.execute(user);
  }

  @Patch('mine')
  @ApiOperation({ summary: 'Rename my family (owner)' })
  async rename(
    @CurrentUser() user: SessionUser,
    @Body() dto: UpdateFamilyDto,
  ): Promise<FamilyView> {
    return this.renameFamily.execute(user.id, dto.name);
  }

  @Post('mine/invitations')
  @ApiOperation({
    summary: 'Invite an address (owner)',
    description:
      'The answer is the same whether or not the address has an account.',
  })
  @ApiResponse({ status: 201 })
  async invite(
    @CurrentUser() user: SessionUser,
    @Body() dto: InviteMemberDto,
  ): Promise<PendingInvitationView> {
    return this.inviteMember.execute(user.id, dto);
  }

  @Delete('mine/invitations/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Cancel a pending invitation (owner)' })
  async cancel(
    @CurrentUser() user: SessionUser,
    @Param('id') id: string,
  ): Promise<void> {
    await this.cancelInvitation.execute(user.id, id);
  }

  @Patch('mine/members/:userId')
  @ApiOperation({ summary: 'Change a member role (owner)' })
  async changeRole(
    @CurrentUser() user: SessionUser,
    @Param('userId') userId: string,
    @Body() dto: ChangeMemberRoleDto,
  ): Promise<FamilyView> {
    return this.changeMemberRole.execute(user.id, userId, dto.role);
  }

  @Delete('mine/members/:userId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove a member (owner)' })
  async remove(
    @CurrentUser() user: SessionUser,
    @Param('userId') userId: string,
  ): Promise<void> {
    await this.removeMember.execute(user.id, userId);
  }

  @Post('mine/leave')
  @HttpCode(204)
  @ApiOperation({ summary: 'Leave my family (adult)' })
  async leave(@CurrentUser() user: SessionUser): Promise<void> {
    await this.leaveFamily.execute(user.id);
  }

  @Post('invitations/:id/accept')
  @HttpCode(200)
  @ApiOperation({ summary: 'Accept an invitation sent to my address' })
  async accept(
    @CurrentUser() user: SessionUser,
    @Param('id') id: string,
  ): Promise<FamilyView> {
    return this.acceptInvitation.execute(user, id);
  }

  @Post('invitations/:id/decline')
  @HttpCode(204)
  @ApiOperation({ summary: 'Decline an invitation sent to my address' })
  async decline(
    @CurrentUser() user: SessionUser,
    @Param('id') id: string,
  ): Promise<void> {
    await this.declineInvitation.execute(user, id);
  }
}
