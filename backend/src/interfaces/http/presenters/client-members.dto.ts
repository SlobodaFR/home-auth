import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FAMILY_ROLES, FamilyRole } from '../../../domain/family/family-role';

export class ClientMemberFamilyMemberDto {
  @ApiProperty() userId!: string;
  @ApiProperty({
    enum: FAMILY_ROLES,
    description:
      'A value a service does not know gets the fewest rights (screen is a shared device)',
  })
  role!: FamilyRole;
}

export class ClientMemberFamilyDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: [ClientMemberFamilyMemberDto] })
  members!: ClientMemberFamilyMemberDto[];
}

export class ClientMembersDto {
  @ApiProperty({
    type: [String],
    description:
      'Ids (JWT sub) of every user who has access to the client: explicit grants and members of attached families',
  })
  userIds!: string[];

  @ApiPropertyOptional({
    type: [ClientMemberFamilyDto],
    description:
      'Only for a client attached to at least one family: those families and their members with roles',
  })
  families?: ClientMemberFamilyDto[];
}
