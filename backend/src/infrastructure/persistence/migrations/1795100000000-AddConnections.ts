import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Connections of a family to an external account (Google), and the capabilities an admin allowed
 * to each client. New tables only, no column added to an existing one (same rollback reasoning as
 * AddFamilies). Foreign keys cascade: dissolving a family deletes its connections, deleting a
 * client deletes its permissions. IF NOT EXISTS: idempotent on a re-run.
 */
export class AddConnections1795100000000 implements MigrationInterface {
  name = 'AddConnections1795100000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "connections" ("id" text PRIMARY KEY NOT NULL, "family_id" text NOT NULL, "provider" text NOT NULL, "status" text NOT NULL, "encrypted_secret" text NOT NULL, "created_at" datetime NOT NULL, CONSTRAINT "FK_c0586f22f0ad3b31c1c91e3dd62" FOREIGN KEY ("family_id") REFERENCES "families" ("id") ON DELETE CASCADE ON UPDATE NO ACTION)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_connections_family_provider" ON "connections" ("family_id", "provider")`,
    );
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "client_connections" ("client_id" text NOT NULL, "capability" text NOT NULL, CONSTRAINT "FK_8e3affd3f710d78119a30ecc5be" FOREIGN KEY ("client_id") REFERENCES "clients" ("id") ON DELETE CASCADE ON UPDATE NO ACTION, PRIMARY KEY ("client_id", "capability"))`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "client_connections"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "connections"`);
  }
}
