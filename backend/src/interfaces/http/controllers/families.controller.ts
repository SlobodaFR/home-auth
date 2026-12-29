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
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { FamilyView } from '../../../application/family/family-view';
import { GetMyFamilyUseCase } from '../../../application/family/get-my-family.use-case';
import {
  ChangeMemberRoleUseCase,
  LeaveFamilyUseCase,
  RemoveMemberUseCase,
  RenameFamilyUseCase,
} from '../../../application/family/manage-family.use-cases';
import { CurrentUser } from '../decorators/current-user.decorator';
import { ChangeMemberRoleDto, UpdateFamilyDto } from '../dto/family.dto';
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
    private readonly changeMemberRole: ChangeMemberRoleUseCase,
    private readonly removeMember: RemoveMemberUseCase,
    private readonly leaveFamily: LeaveFamilyUseCase,
  ) {}

  @Get('mine')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'My family (or null)' })
  async mine(
    @CurrentUser() user: SessionUser,
  ): Promise<{ family: FamilyView | null }> {
    return this.getMyFamily.execute(user.id);
  }

  @Patch('mine')
  @ApiOperation({ summary: 'Rename my family (owner)' })
  async rename(
    @CurrentUser() user: SessionUser,
    @Body() dto: UpdateFamilyDto,
  ): Promise<FamilyView> {
    return this.renameFamily.execute(user.id, dto.name);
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
}
