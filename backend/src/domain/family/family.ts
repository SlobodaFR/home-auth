export interface FamilyProps {
  id: string;
  name: string;
}

export const FAMILY_NAME_MAX_LENGTH = 60;

/** A household. Members and attached clients are held by separate records. */
export class Family {
  private constructor(private readonly props: FamilyProps) {}

  static create(props: FamilyProps): Family {
    if (!props.id.trim()) {
      throw new Error('Family id must not be empty');
    }
    const name = props.name.trim();
    if (!name || name.length > FAMILY_NAME_MAX_LENGTH) {
      throw new Error(
        `Family name must be 1 to ${FAMILY_NAME_MAX_LENGTH.toString()} characters`,
      );
    }
    return new Family({ id: props.id, name });
  }

  get id(): string {
    return this.props.id;
  }

  get name(): string {
    return this.props.name;
  }

  rename(name: string): Family {
    return Family.create({ ...this.props, name });
  }
}
