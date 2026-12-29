import { Module } from '@nestjs/common';
import {
  CompleteGoogleLinkUseCase,
  ListConnectionsUseCase,
  ListMyConnectionsUseCase,
  StartGoogleLinkUseCase,
  UnlinkGoogleUseCase,
  UnlinkMyGoogleUseCase,
} from '../../../application/connection/google-connection.use-cases';
import { GoogleTokenUseCase } from '../../../application/connection/google-token.use-case';
import { ConnectionsController } from '../controllers/connections.controller';

@Module({
  controllers: [ConnectionsController],
  providers: [
    ListConnectionsUseCase,
    ListMyConnectionsUseCase,
    StartGoogleLinkUseCase,
    CompleteGoogleLinkUseCase,
    UnlinkGoogleUseCase,
    UnlinkMyGoogleUseCase,
    GoogleTokenUseCase,
  ],
})
export class ConnectionsModule {}
