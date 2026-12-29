import { Module } from '@nestjs/common';
import {
  CompleteGoogleLinkUseCase,
  ListConnectionsUseCase,
  StartGoogleLinkUseCase,
  UnlinkGoogleUseCase,
} from '../../../application/connection/google-connection.use-cases';
import { GoogleTokenUseCase } from '../../../application/connection/google-token.use-case';
import { ConnectionsController } from '../controllers/connections.controller';

@Module({
  controllers: [ConnectionsController],
  providers: [
    ListConnectionsUseCase,
    StartGoogleLinkUseCase,
    CompleteGoogleLinkUseCase,
    UnlinkGoogleUseCase,
    GoogleTokenUseCase,
  ],
})
export class ConnectionsModule {}
