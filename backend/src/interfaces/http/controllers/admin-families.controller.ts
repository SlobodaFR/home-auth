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
  AdminFamilyView,
  AttachClientUseCase,
  CreateFamilyUseCase,
  DetachClientUseCase,
  DissolveFamilyUseCase,
  ListFamiliesUseCase,
} from '../../../application/family/admin-families.use-cases';
import { CreateFamilyDto } from '../dto/family.dto';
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
      'Removes members, invitations and attachments, then cuts the access of members who keep no other (refresh tokens, access_revoked webhook).',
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
}
