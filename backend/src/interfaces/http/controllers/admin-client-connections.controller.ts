import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  AllowClientConnectionUseCase,
  ListClientConnectionsUseCase,
  RevokeClientConnectionUseCase,
} from '../../../application/connection/client-connections.use-cases';
import {
  CAPABILITIES,
  Capability,
  isCapability,
} from '../../../domain/connection/connection';
import { AdminGuard } from '../guards/admin.guard';
import { SameOriginGuard } from '../guards/same-origin.guard';
import { SessionAuthGuard } from '../guards/session-auth.guard';
import { SESSION_SECURITY_SCHEME } from '../session-cookie';

function capabilityOf(value: string): Capability {
  if (!isCapability(value)) {
    throw new BadRequestException(
      `capability must be one of: ${CAPABILITIES.join(', ')}`,
    );
  }
  return value;
}

/** What a client may do through the connections of the families attached to it. Empty by default. */
@ApiTags('Admin - Clients')
@ApiCookieAuth(SESSION_SECURITY_SCHEME)
@Controller('admin/clients')
@UseGuards(SameOriginGuard, SessionAuthGuard, AdminGuard)
export class AdminClientConnectionsController {
  constructor(
    private readonly listConnections: ListClientConnectionsUseCase,
    private readonly allowConnection: AllowClientConnectionUseCase,
    private readonly revokeConnection: RevokeClientConnectionUseCase,
  ) {}

  @Get(':id/connections')
  @ApiOperation({ summary: 'Capabilities allowed to a client' })
  list(@Param('id') id: string): Promise<Capability[]> {
    return this.listConnections.execute(id);
  }

  @Put(':id/connections/:capability')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Allow a capability (idempotent)',
    description:
      "Lets the client's secret use, through home-auth, what the attached families connected. google-calendar.events: list their Google calendars; read, create, change and delete events.",
  })
  async allow(
    @Param('id') id: string,
    @Param('capability') capability: string,
  ): Promise<void> {
    await this.allowConnection.execute(id, capabilityOf(capability));
  }

  @Delete(':id/connections/:capability')
  @HttpCode(204)
  @ApiOperation({ summary: 'Withdraw a capability (idempotent)' })
  async revoke(
    @Param('id') id: string,
    @Param('capability') capability: string,
  ): Promise<void> {
    await this.revokeConnection.execute(id, capabilityOf(capability));
  }
}
