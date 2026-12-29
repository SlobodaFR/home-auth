import { Injectable } from '@nestjs/common';
import { FamilyRepository } from '../../domain/family/family.repository';
import { FamilyView, FamilyViewBuilder } from './family-view';

@Injectable()
export class GetMyFamilyUseCase {
  constructor(
    private readonly families: FamilyRepository,
    private readonly viewBuilder: FamilyViewBuilder,
  ) {}

  async execute(userId: string): Promise<{ family: FamilyView | null }> {
    const membership = await this.families.findMembership(userId);
    return {
      family: membership
        ? await this.viewBuilder.build(membership.familyId, membership.role)
        : null,
    };
  }
}
