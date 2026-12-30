import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { RECIPE_ID_PATTERN } from '../../../application/connection/cookidoo-recipes';

/** Never a `@ApiProperty({ example })` with a real-looking value, nor a validation message with the value. */
export class LinkCookidooDto {
  @ApiProperty({ description: 'E-mail of the French Cookidoo account' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(254)
  email!: string;

  @ApiProperty({
    description:
      'Kept encrypted by home-auth to reconnect by itself; never returned nor logged',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  password!: string;
}

export class CookidooServiceRequestDto {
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

export class CookidooSearchDto extends CookidooServiceRequestDto {
  @ApiProperty({ minLength: 2, maxLength: 80 })
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  query!: string;
}

export class CookidooGetDto extends CookidooServiceRequestDto {
  @ApiProperty({ enum: ['cookidoo', 'custom'] })
  @IsIn(['cookidoo', 'custom'])
  kind!: 'cookidoo' | 'custom';

  @ApiProperty({ description: String(RECIPE_ID_PATTERN) })
  @IsString()
  @Matches(RECIPE_ID_PATTERN)
  id!: string;
}

export class RecipeRefDto {
  @ApiProperty({ enum: ['cookidoo', 'custom'] }) kind!: string;
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() url!: string;
}

export class RecipeIngredientDto {
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: String }) quantity!: string | null;
}

export class RecipeDto extends RecipeRefDto {
  @ApiProperty({ nullable: true, type: Number }) servings!: number | null;
  @ApiProperty({ type: [RecipeIngredientDto] })
  ingredients!: RecipeIngredientDto[];
}

export class CookidooSearchResponseDto {
  @ApiProperty() connection_id!: string;
  @ApiProperty({ type: [RecipeRefDto] }) recipes!: RecipeRefDto[];
}

export class CookidooSavedResponseDto {
  @ApiProperty() connection_id!: string;
  @ApiProperty({ type: [RecipeRefDto] }) shopping!: RecipeRefDto[];
  @ApiProperty({ type: [RecipeRefDto] }) custom!: RecipeRefDto[];
}

export class CookidooRecipeResponseDto {
  @ApiProperty() connection_id!: string;
  @ApiProperty({ type: RecipeDto }) recipe!: RecipeDto;
}
