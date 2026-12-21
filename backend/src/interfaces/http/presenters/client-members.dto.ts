import { ApiProperty } from '@nestjs/swagger';

export class ClientMembersDto {
  @ApiProperty({
    type: [String],
    description: 'Ids (JWT sub) of the users who have access to the client',
  })
  userIds!: string[];
}
