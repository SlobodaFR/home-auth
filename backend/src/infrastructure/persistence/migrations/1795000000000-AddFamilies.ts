import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Families, their members, invitations and the clients attached to them. New tables only, no
 * column added to an existing one: SchemaGuard of the previous version refuses an unknown column
 * but ignores an unknown table, so a rollback of the image still boots on this database (and
 * simply stops granting family access). Foreign keys cascade, so deleting a family, a client or a
 * user cannot leave orphans (SQLite enforces them: TypeORM turns `foreign_keys` on).
 * IF NOT EXISTS: idempotent on a re-run.
 */
export class AddFamilies1795000000000 implements MigrationInterface {
  name = 'AddFamilies1795000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "families" ("id" text PRIMARY KEY NOT NULL, "name" text NOT NULL, "created_at" datetime NOT NULL DEFAULT (datetime('now')))`,
    );
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "family_members" ("user_id" text PRIMARY KEY NOT NULL, "family_id" text NOT NULL, "role" text NOT NULL, CONSTRAINT "FK_081fe336d41be74c68b81e8b6d7" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE NO ACTION, CONSTRAINT "FK_0bb82eed69c26581e0884653814" FOREIGN KEY ("family_id") REFERENCES "families" ("id") ON DELETE CASCADE ON UPDATE NO ACTION)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_family_members_family_id" ON "family_members" ("family_id")`,
    );
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "family_invitations" ("id" text PRIMARY KEY NOT NULL, "family_id" text NOT NULL, "email" text NOT NULL, "name" text NOT NULL, "role" text NOT NULL, "invited_by_user_id" text NOT NULL, "status" text NOT NULL, "created_at" datetime NOT NULL, "expires_at" datetime NOT NULL, CONSTRAINT "FK_f25f21826fe18167fd2ee1aeec5" FOREIGN KEY ("family_id") REFERENCES "families" ("id") ON DELETE CASCADE ON UPDATE NO ACTION)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_family_invitations_family_id" ON "family_invitations" ("family_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_family_invitations_email" ON "family_invitations" ("email")`,
    );
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "client_families" ("family_id" text NOT NULL, "client_id" text NOT NULL, CONSTRAINT "FK_3ba96627ebe1851479e657cd51b" FOREIGN KEY ("family_id") REFERENCES "families" ("id") ON DELETE CASCADE ON UPDATE NO ACTION, CONSTRAINT "FK_d8bc4ef3aa721be395af403aab7" FOREIGN KEY ("client_id") REFERENCES "clients" ("id") ON DELETE CASCADE ON UPDATE NO ACTION, PRIMARY KEY ("family_id", "client_id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_client_families_client_id" ON "client_families" ("client_id")`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "client_families"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "family_invitations"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "family_members"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "families"`);
  }
}
