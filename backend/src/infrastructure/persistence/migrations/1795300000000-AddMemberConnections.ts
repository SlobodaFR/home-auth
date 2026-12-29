import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A member's own external account (Google), next to their family's. New table only, no column on
 * an existing one (same rollback reasoning as AddFamilies): the previous image ignores the table,
 * and the cascade still plays under it. The foreign key is the MEMBERSHIP, `family_members(user_id)`:
 * leaving, being removed or the dissolution of the family deletes the personal connection.
 */
export class AddMemberConnections1795300000000 implements MigrationInterface {
  name = 'AddMemberConnections1795300000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "member_connections" ("id" text PRIMARY KEY NOT NULL, "user_id" text NOT NULL, "provider" text NOT NULL, "status" text NOT NULL, "encrypted_secret" text NOT NULL, "created_at" datetime NOT NULL, CONSTRAINT "FK_575e3e798db41594a72aad4f9b7" FOREIGN KEY ("user_id") REFERENCES "family_members" ("user_id") ON DELETE CASCADE ON UPDATE NO ACTION)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_member_connections_user_provider" ON "member_connections" ("user_id", "provider")`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "member_connections"`);
  }
}
