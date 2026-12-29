import { Module } from '@nestjs/common';
import {
  AcceptInvitationUseCase,
  CancelInvitationUseCase,
  DeclineInvitationUseCase,
  InviteMemberUseCase,
} from '../../../application/family/family-invitations.use-cases';
import { GetMyFamilyUseCase } from '../../../application/family/get-my-family.use-case';
import {
  ChangeMemberRoleUseCase,
  LeaveFamilyUseCase,
  RemoveMemberUseCase,
  RenameFamilyUseCase,
} from '../../../application/family/manage-family.use-cases';
import { FamiliesController } from '../controllers/families.controller';

@Module({
  controllers: [FamiliesController],
  providers: [
    GetMyFamilyUseCase,
    RenameFamilyUseCase,
    InviteMemberUseCase,
    CancelInvitationUseCase,
    ChangeMemberRoleUseCase,
    RemoveMemberUseCase,
    LeaveFamilyUseCase,
    AcceptInvitationUseCase,
    DeclineInvitationUseCase,
  ],
})
export class FamiliesModule {}
