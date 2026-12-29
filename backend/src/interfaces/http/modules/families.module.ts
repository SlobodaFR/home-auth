import { Module } from '@nestjs/common';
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
    ChangeMemberRoleUseCase,
    RemoveMemberUseCase,
    LeaveFamilyUseCase,
  ],
})
export class FamiliesModule {}
