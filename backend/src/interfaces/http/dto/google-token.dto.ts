import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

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
}

export class GoogleTokenResponseDto {
  @ApiProperty() access_token!: string;
  @ApiProperty({ description: 'ISO 8601' }) expires_at!: string;
  @ApiProperty({
    description:
      'Changes when the family links again: drop everything read with the previous id',
  })
  connection_id!: string;
}
