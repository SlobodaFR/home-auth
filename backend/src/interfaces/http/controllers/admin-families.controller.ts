import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  AddOrChangeFamilyMemberUseCase,
  AdminFamilyView,
  AdminRemoveFamilyMemberUseCase,
  AttachClientUseCase,
  CreateFamilyUseCase,
  DetachClientUseCase,
  DissolveFamilyUseCase,
  ListFamiliesUseCase,
} from '../../../application/family/admin-families.use-cases';
import { CreateFamilyDto, SetFamilyMemberDto } from '../dto/family.dto';
import { AdminGuard } from '../guards/admin.guard';
import { SameOriginGuard } from '../guards/same-origin.guard';
import { SessionAuthGuard } from '../guards/session-auth.guard';
import { SESSION_SECURITY_SCHEME } from '../session-cookie';

@ApiTags('Admin - Families')
@ApiCookieAuth(SESSION_SECURITY_SCHEME)
@Controller('admin/families')
@UseGuards(SameOriginGuard, SessionAuthGuard, AdminGuard)
export class AdminFamiliesController {
  constructor(
    private readonly listFamilies: ListFamiliesUseCase,
    private readonly createFamily: CreateFamilyUseCase,
    private readonly dissolveFamily: DissolveFamilyUseCase,
    private readonly attachClient: AttachClientUseCase,
    private readonly detachClient: DetachClientUseCase,
    private readonly setMember: AddOrChangeFamilyMemberUseCase,
    private readonly removeMember: AdminRemoveFamilyMemberUseCase,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List families' })
  list(): Promise<AdminFamilyView[]> {
    return this.listFamilies.execute();
  }

  @Post()
  @ApiOperation({ summary: 'Create a family and name its owner' })
  @ApiResponse({ status: 201 })
  @ApiResponse({ status: 404, description: 'Unknown user' })
  @ApiResponse({ status: 409, description: 'The user already has a family' })
  create(@Body() dto: CreateFamilyDto): Promise<AdminFamilyView> {
    return this.createFamily.execute(dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Dissolve a family',
    description:
      'Removes members and attachments, then cuts the access of members who keep no other (refresh tokens, access_revoked webhook).',
  })
  async dissolve(@Param('id') id: string): Promise<void> {
    await this.dissolveFamily.execute(id);
  }

  @Put(':id/clients/:clientId')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Attach a client to a family (idempotent, no webhook)',
  })
  async attach(
    @Param('id') id: string,
    @Param('clientId') clientId: string,
  ): Promise<void> {
    await this.attachClient.execute(id, clientId);
  }

  @Delete(':id/clients/:clientId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Detach a client from a family (idempotent)' })
  async detach(
    @Param('id') id: string,
    @Param('clientId') clientId: string,
  ): Promise<void> {
    await this.detachClient.execute(id, clientId);
  }

  @Put(':id/members/:userId')
  @HttpCode(204)
  @ApiOperation({
    summary:
      'Add a user to a family, or change their role (idempotent, no webhook)',
    description:
      'The access is given at once; services reconcile within 15 minutes, as for an attachment.',
  })
  @ApiResponse({ status: 404, description: 'Unknown family or user' })
  @ApiResponse({
    status: 409,
    description: 'ALREADY_IN_FAMILY (another family) or OWNER_IMMUTABLE',
  })
  async putMember(
    @Param('id') id: string,
    @Param('userId') userId: string,
    @Body() dto: SetFamilyMemberDto,
  ): Promise<void> {
    await this.setMember.execute(id, userId, dto.role);
  }

  @Delete(':id/members/:userId')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Remove a member (not the owner)',
    description:
      'Cuts the access the user loses: refresh tokens, then the access_revoked webhook.',
  })
  @ApiResponse({ status: 404, description: 'Unknown family or not a member' })
  @ApiResponse({ status: 409, description: 'OWNER_IMMUTABLE' })
  async deleteMember(
    @Param('id') id: string,
    @Param('userId') userId: string,
  ): Promise<void> {
    await this.removeMember.execute(id, userId);
  }
}
