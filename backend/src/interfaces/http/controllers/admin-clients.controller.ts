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
import { CreateClientUseCase } from '../../../application/admin/create-client.use-case';
import { DeleteClientUseCase } from '../../../application/admin/delete-client.use-case';
import { ListClientsUseCase } from '../../../application/admin/list-clients.use-case';
import {
  GrantClientAccessUseCase,
  ListClientAccessUseCase,
  RevokeClientAccessUseCase,
} from '../../../application/admin/manage-client-access.use-case';
import { ListClientFamilyAccessUseCase } from '../../../application/family/admin-families.use-cases';
import { RegenerateWebhookSecretUseCase } from '../../../application/admin/regenerate-webhook-secret.use-case';
import { UpdateClientUseCase } from '../../../application/admin/update-client.use-case';
import { CreateClientDto } from '../dto/create-client.dto';
import { GrantClientAccessDto } from '../dto/grant-client-access.dto';
import { UpdateClientDto } from '../dto/update-client.dto';
import { AdminGuard } from '../guards/admin.guard';
import { SameOriginGuard } from '../guards/same-origin.guard';
import { SessionAuthGuard } from '../guards/session-auth.guard';
import {
  ClientDto,
  ClientSummaryDto,
  toClientDto,
  toClientSummaryDto,
} from '../presenters/client.presenter';
import { CreateClientResponseDto } from '../presenters/create-client-response.dto';
import { WebhookSecretResponseDto } from '../presenters/webhook-secret-response.dto';
import { SESSION_SECURITY_SCHEME } from '../session-cookie';

@ApiTags('Admin - Clients')
@ApiCookieAuth(SESSION_SECURITY_SCHEME)
@Controller('admin/clients')
// SameOriginGuard first: a cross-site form must be refused before any session work.
@UseGuards(SameOriginGuard, SessionAuthGuard, AdminGuard)
export class AdminClientsController {
  constructor(
    private readonly listClientsUseCase: ListClientsUseCase,
    private readonly createClientUseCase: CreateClientUseCase,
    private readonly updateClientUseCase: UpdateClientUseCase,
    private readonly deleteClientUseCase: DeleteClientUseCase,
    private readonly grantClientAccessUseCase: GrantClientAccessUseCase,
    private readonly revokeClientAccessUseCase: RevokeClientAccessUseCase,
    private readonly listClientAccessUseCase: ListClientAccessUseCase,
    private readonly regenerateWebhookSecretUseCase: RegenerateWebhookSecretUseCase,
    private readonly listClientFamilyAccessUseCase: ListClientFamilyAccessUseCase,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List OAuth2 clients' })
  @ApiResponse({ status: 200, type: [ClientSummaryDto] })
  async list(): Promise<ClientSummaryDto[]> {
    return (await this.listClientsUseCase.execute()).map(toClientSummaryDto);
  }

  @Post()
  @ApiOperation({ summary: 'Register a new OAuth2 client' })
  @ApiResponse({ status: 201, type: CreateClientResponseDto })
  async create(
    @Body() dto: CreateClientDto,
  ): Promise<{ client: ClientDto; clientSecret: string }> {
    const { client, clientSecret } = await this.createClientUseCase.execute({
      id: dto.id,
      name: dto.name,
      redirectUris: dto.redirectUris,
      logoutWebhookUrl: dto.logoutWebhookUrl ?? null,
    });
    return { client: toClientDto(client), clientSecret };
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update an OAuth2 client' })
  @ApiResponse({ status: 200, type: ClientDto })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateClientDto,
  ): Promise<ClientDto> {
    return toClientDto(await this.updateClientUseCase.execute(id, dto));
  }

  @Post(':id/webhook-secret')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Generate or regenerate the logout webhook signing secret',
    description:
      'The secret is returned in this response only. A regeneration keeps the previous secret signing for 24 h (two v1= entries).',
  })
  @ApiResponse({ status: 201, type: WebhookSecretResponseDto })
  async regenerateWebhookSecret(
    @Param('id') id: string,
  ): Promise<WebhookSecretResponseDto> {
    return this.regenerateWebhookSecretUseCase.execute(id);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete an OAuth2 client' })
  @ApiResponse({ status: 204, description: 'Client deleted' })
  async delete(@Param('id') id: string): Promise<void> {
    await this.deleteClientUseCase.execute(id);
  }

  @Get(':id/access')
  @ApiOperation({ summary: 'List user IDs granted access to a client' })
  @ApiResponse({ status: 200, type: [String] })
  async listAccess(@Param('id') id: string): Promise<string[]> {
    return this.listClientAccessUseCase.execute(id);
  }

  @Get(':id/family-access')
  @ApiOperation({
    summary: 'List the access a client gives through attached families',
    description: 'GET :id/access keeps listing explicit grants only.',
  })
  async listFamilyAccess(
    @Param('id') id: string,
  ): Promise<{ userId: string; familyId: string; role: string }[]> {
    return this.listClientFamilyAccessUseCase.execute(id);
  }

  @Post(':id/access')
  @HttpCode(204)
  @ApiOperation({ summary: 'Grant a user access to a client' })
  @ApiResponse({ status: 204, description: 'Access granted' })
  async grantAccess(
    @Param('id') id: string,
    @Body() dto: GrantClientAccessDto,
  ): Promise<void> {
    await this.grantClientAccessUseCase.execute(id, dto.userId);
  }

  @Delete(':id/access/:userId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Revoke a user access to a client' })
  @ApiResponse({ status: 204, description: 'Access revoked' })
  @ApiResponse({
    status: 409,
    description:
      'ACCESS_FROM_FAMILY: the user is a member of a family attached to the client; nothing was changed',
  })
  async revokeAccess(
    @Param('id') id: string,
    @Param('userId') userId: string,
  ): Promise<void> {
    await this.revokeClientAccessUseCase.execute(id, userId);
  }
}
