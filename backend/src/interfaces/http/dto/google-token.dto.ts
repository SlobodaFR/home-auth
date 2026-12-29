import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength, ValidateIf } from 'class-validator';

export class GoogleTokenRequestDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  client_id!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  client_secret!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  family_id!: string;

  @ApiProperty({
    required: false,
    description:
      "A member's own Google account instead of the family's. Absent: the family's.",
  })
  @ValidateIf((o: { user_id?: unknown }) => o.user_id !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  user_id?: string;
}

export class GoogleTokenResponseDto {
  @ApiProperty() access_token!: string;
  @ApiProperty({ description: 'ISO 8601' }) expires_at!: string;
  @ApiProperty({
    description:
      'Changes when the family links again: drop everything read with the previous id',
  })
  connection_id!: string;
  @ApiProperty({
    required: false,
    description: 'Echo of the request user_id, present only when it had one',
  })
  user_id?: string;
}
