import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import {
  ADMIN_ADDABLE_ROLES,
  AdminAddableRole,
  ASSIGNABLE_ROLES,
  AssignableRole,
} from '../../../domain/family/family-role';
import { FAMILY_NAME_MAX_LENGTH } from '../../../domain/family/family';

export class UpdateFamilyDto {
  @ApiProperty({ maxLength: FAMILY_NAME_MAX_LENGTH })
  @IsString()
  @IsNotEmpty()
  @MaxLength(FAMILY_NAME_MAX_LENGTH)
  name!: string;
}

export class ChangeMemberRoleDto {
  @ApiProperty({ enum: ASSIGNABLE_ROLES })
  @IsIn(ASSIGNABLE_ROLES)
  role!: AssignableRole;
}

export class SetFamilyMemberDto {
  @ApiProperty({
    enum: ADMIN_ADDABLE_ROLES,
    description:
      '`screen` is only given when adding an account, and never changes',
  })
  @IsIn(ADMIN_ADDABLE_ROLES)
  role!: AdminAddableRole;
}

export class CreateFamilyDto {
  @ApiProperty({ maxLength: FAMILY_NAME_MAX_LENGTH })
  @IsString()
  @IsNotEmpty()
  @MaxLength(FAMILY_NAME_MAX_LENGTH)
  name!: string;

  @ApiProperty({ description: 'Id of the user who becomes the owner' })
  @IsString()
  @IsNotEmpty()
  ownerUserId!: string;
}
