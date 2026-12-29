import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ClientMemberFamilyMemberDto {
  @ApiProperty() userId!: string;
  @ApiProperty({ enum: ['owner', 'adult', 'child'] })
  role!: 'owner' | 'adult' | 'child';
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
