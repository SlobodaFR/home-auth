import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FamilyRepository } from '../../domain/family/family.repository';
import { User } from '../../domain/user/user';
import { UserRepository } from '../../domain/user/user.repository';

export interface UpdateUserInput {
  name?: string;
  isAdmin?: boolean;
}

@Injectable()
export class UpdateUserUseCase {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly families: FamilyRepository,
  ) {}

  /**
   * @param actorId the admin making the change. An admin cannot remove their own admin role: since
   * only admins can demote, at least one admin remains under sequential use (two admins demoting
   * each other concurrently is not prevented). A screen cannot be made an administrator (and the
   * reverse is checked when the screen is added): two concurrent writes are not prevented.
   */
  async execute(
    actorId: string,
    userId: string,
    input: UpdateUserInput,
  ): Promise<User> {
    if (actorId === userId && input.isAdmin === false) {
      throw new ForbiddenException('You cannot remove your own admin role');
    }

    let user = await this.userRepository.findById(userId);
    if (!user) {
      throw new NotFoundException(`User ${userId} not found`);
    }

    if (
      input.isAdmin === true &&
      (await this.families.findMembership(userId))?.role === 'screen'
    ) {
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        code: 'SCREEN_CANNOT_BE_ADMIN',
        message: 'Un écran de famille ne peut pas être administrateur.',
      });
    }
    if (input.name !== undefined) {
      user = user.rename(input.name);
    }
    if (input.isAdmin !== undefined) {
      user = user.withAdmin(input.isAdmin);
    }

    await this.userRepository.save(user);
    return user;
  }
}
