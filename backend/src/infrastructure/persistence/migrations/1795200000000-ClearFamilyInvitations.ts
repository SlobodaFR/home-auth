import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Family invitations are gone (the admin now adds members from the list of accounts): pending
 * rows hold e-mail addresses and names nobody can use any more, so they are deleted.
 *
 * The `family_invitations` TABLE STAYS, on purpose. The previous image (2.5.0) still boots on the
 * migrated database during a rollback, and SchemaGuard there needs every table it knows. An
 * unknown table is ignored by the new entity set. Dropping it would also make `down` lossy. `down`
 * is empty: deleted invitations cannot come back, and an empty table is a valid old state.
 */
export class ClearFamilyInvitations1795200000000 implements MigrationInterface {
  name = 'ClearFamilyInvitations1795200000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM "family_invitations"`);
  }

  async down(): Promise<void> {
    // Nothing to restore.
  }
}
