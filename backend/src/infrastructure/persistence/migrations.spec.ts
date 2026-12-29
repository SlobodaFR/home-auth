import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { DataSource } from 'typeorm';
import { ENTITIES } from './entities';
import { MIGRATIONS } from './migrations';
import { InitialSchema1794400000000 } from './migrations/1794400000000-InitialSchema';
import { AddClientWebhookSecrets1794600000000 } from './migrations/1794600000000-AddClientWebhookSecrets';
import { AddUserSessionVersion1794700000000 } from './migrations/1794700000000-AddUserSessionVersion';
import { AddRefreshTokenFamilies1794800000000 } from './migrations/1794800000000-AddRefreshTokenFamilies';
import { AddTokenReuseMarkers1794900000000 } from './migrations/1794900000000-AddTokenReuseMarkers';
import { AddFamilies1795000000000 } from './migrations/1795000000000-AddFamilies';
import { SchemaGuard } from './schema-guard';
import { ConnectionOrmEntity } from './entities/connection.orm-entity';
import { ClientConnectionOrmEntity } from './entities/client-connection.orm-entity';
import { ClientFamilyOrmEntity } from './entities/client-family.orm-entity';
import { FamilyInvitationOrmEntity } from '../../test-support/previous-release-entities';
import { FamilyMemberOrmEntity } from './entities/family-member.orm-entity';
import { FamilyOrmEntity } from './entities/family.orm-entity';
import { AuthorizationCodeOrmEntity } from './entities/authorization-code.orm-entity';
import { ClientAccessOrmEntity } from './entities/client-access.orm-entity';
import { ClientOrmEntity } from './entities/client.orm-entity';
import { MagicLinkTokenOrmEntity } from './entities/magic-link-token.orm-entity';
import { RefreshTokenOrmEntity } from './entities/refresh-token.orm-entity';
import { UserOrmEntity } from './entities/user.orm-entity';

function dataSource(database: string, synchronize = false): DataSource {
  return new DataSource({
    type: 'better-sqlite3',
    database,
    entities: ENTITIES,
    migrations: MIGRATIONS,
    synchronize,
  });
}

describe('database migrations', () => {
  // Any entity change without its migration makes this fail.
  it('produce exactly the schema the entities describe', async () => {
    const ds = dataSource(':memory:');
    await ds.initialize();
    await ds.runMigrations();

    const pending = await ds.driver.createSchemaBuilder().log();

    expect(pending.upQueries.map((query) => query.query)).toEqual([]);
    await ds.destroy();
  });

  // Production was created by synchronize: true; the first migration must adopt it untouched.
  it('adopt a database created by synchronize without losing data', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'prod.sqlite');
    const legacy = dataSource(file, true);
    await legacy.initialize();
    await legacy.query(
      "INSERT INTO users (id, email, name, is_admin, created_at) VALUES ('u1', 'a@example.com', 'Alice', 1, datetime('now'))",
    );
    await legacy.destroy();

    const migrated = dataSource(file);
    await migrated.initialize();
    const applied = await migrated.runMigrations();

    expect(applied.map((migration) => migration.name)).toEqual(
      MIGRATIONS.map((migration) => migration.name),
    );
    expect(await migrated.query('SELECT id, email FROM users')).toEqual([
      { id: 'u1', email: 'a@example.com' },
    ]);
    expect(
      (await migrated.driver.createSchemaBuilder().log()).upQueries,
    ).toEqual([]);
    await migrated.destroy();
  });

  it('add users.session_version with 0 for existing users', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'old.sqlite');
    const old = new DataSource({
      type: 'better-sqlite3',
      database: file,
      entities: ENTITIES,
      migrations: [InitialSchema1794400000000],
      synchronize: false,
    });
    await old.initialize();
    await old.runMigrations();
    await old.query(
      "INSERT INTO users (id, email, name, is_admin, created_at) VALUES ('u1', 'a@example.com', 'Alice', 1, datetime('now'))",
    );
    await old.destroy();

    const migrated = dataSource(file);
    await migrated.initialize();
    await migrated.runMigrations();

    expect(
      await migrated.query('SELECT id, session_version FROM users'),
    ).toEqual([{ id: 'u1', session_version: 0 }]);
    await migrated.destroy();
  });

  it('make the session_version migration a no-op when the column already exists', async () => {
    const ds = dataSource(':memory:');
    await ds.initialize();
    await ds.runMigrations();

    const queryRunner = ds.createQueryRunner();
    await new AddUserSessionVersion1794700000000().up(queryRunner);
    await queryRunner.release();

    expect(await ds.query('PRAGMA table_info("users")')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'session_version' }),
      ]),
    );
    await ds.destroy();
  });

  it('add the webhook secret columns to an existing clients table, without touching its rows', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'prod.sqlite');
    const before = new DataSource({
      type: 'better-sqlite3',
      database: file,
      entities: ENTITIES,
      migrations: [InitialSchema1794400000000],
      synchronize: false,
    });
    await before.initialize();
    await before.runMigrations();
    await before.query(
      "INSERT INTO clients (id, name, client_secret_hash, redirect_uris, logout_webhook_url) VALUES ('budget', 'Budget', 'h', '[]', 'https://b.example.com/h?secret=x')",
    );
    await before.destroy();

    const migrated = dataSource(file);
    await migrated.initialize();
    await migrated.runMigrations();

    expect(
      await migrated.query(
        'SELECT id, logout_webhook_url, webhook_secret, webhook_secret_previous, webhook_secret_previous_expires_at FROM clients',
      ),
    ).toEqual([
      {
        id: 'budget',
        logout_webhook_url: 'https://b.example.com/h?secret=x',
        webhook_secret: null,
        webhook_secret_previous: null,
        webhook_secret_previous_expires_at: null,
      },
    ]);
    expect(
      (await migrated.driver.createSchemaBuilder().log()).upQueries,
    ).toEqual([]);
    await migrated.destroy();
  });

  // The webhook secrets migration (1794600000000) was merged after 1794700000000..1794900000000
  // had already run in production: TypeORM must still apply it, whatever the timestamps order.
  it('apply the webhook secrets migration on a database already at the latest previous schema', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'prod.sqlite');
    const before = new DataSource({
      type: 'better-sqlite3',
      database: file,
      migrations: MIGRATIONS.filter(
        (migration) => migration !== AddClientWebhookSecrets1794600000000,
      ),
    });
    await before.initialize();
    await before.runMigrations();
    await before.query(
      "INSERT INTO clients (id, name, client_secret_hash, redirect_uris, logout_webhook_url) VALUES ('budget', 'Budget', 'h', '[]', 'https://b.example.com/h?secret=x')",
    );
    await before.destroy();

    const migrated = dataSource(file);
    await migrated.initialize();
    const applied = await migrated.runMigrations();

    expect(applied.map((migration) => migration.name)).toEqual([
      'AddClientWebhookSecrets1794600000000',
    ]);
    expect(
      await migrated.query(
        'SELECT id, logout_webhook_url, webhook_secret FROM clients',
      ),
    ).toEqual([
      {
        id: 'budget',
        logout_webhook_url: 'https://b.example.com/h?secret=x',
        webhook_secret: null,
      },
    ]);
    expect(
      (await migrated.driver.createSchemaBuilder().log()).upQueries,
    ).toEqual([]);
    await migrated.destroy();
  });

  it('make the webhook secrets migration a no-op when the columns already exist', async () => {
    const ds = dataSource(':memory:');
    await ds.initialize();
    await ds.runMigrations();

    const queryRunner = ds.createQueryRunner();
    await new AddClientWebhookSecrets1794600000000().up(queryRunner);
    await queryRunner.release();

    expect(await ds.query('PRAGMA table_info("clients")')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'webhook_secret' }),
        expect.objectContaining({ name: 'webhook_secret_previous' }),
        expect.objectContaining({
          name: 'webhook_secret_previous_expires_at',
        }),
      ]),
    );
    await ds.destroy();
  });

  it('backfill each existing refresh token as its own family, not rotated', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'prod.sqlite');
    const before = new DataSource({
      type: 'better-sqlite3',
      database: file,
      migrations: [InitialSchema1794400000000],
    });
    await before.initialize();
    await before.runMigrations();
    await before.query(
      "INSERT INTO refresh_tokens (id, token_hash, user_id, client_id, expires_at) VALUES ('rt1', 'h1', 'u1', 'budget', datetime('now', '+1 day'))",
    );
    await before.destroy();

    const migrated = dataSource(file);
    await migrated.initialize();
    await migrated.runMigrations();

    expect(
      await migrated.query(
        'SELECT id, family_id, rotated_at FROM refresh_tokens',
      ),
    ).toEqual([{ id: 'rt1', family_id: 'rt1', rotated_at: null }]);
    await migrated.destroy();
  });

  it('add empty reuse markers to a database at the previous schema, keeping its rows', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'prod.sqlite');
    const before = new DataSource({
      type: 'better-sqlite3',
      database: file,
      migrations: [
        InitialSchema1794400000000,
        AddClientWebhookSecrets1794600000000,
        AddUserSessionVersion1794700000000,
        AddRefreshTokenFamilies1794800000000,
      ],
    });
    await before.initialize();
    await before.runMigrations();
    await before.query(
      "INSERT INTO refresh_tokens (id, token_hash, user_id, client_id, expires_at, family_id, rotated_at) VALUES ('rt1', 'h1', 'u1', 'budget', datetime('now', '+1 day'), 'f1', datetime('now'))",
    );
    await before.query(
      "INSERT INTO authorization_codes (code_hash, user_id, client_id, redirect_uri, expires_at, used) VALUES ('c1', 'u1', 'budget', 'https://b/cb', datetime('now', '+1 minute'), 1)",
    );
    await before.destroy();

    const migrated = dataSource(file);
    await migrated.initialize();
    const applied = await migrated.runMigrations();

    expect(applied.map((migration) => migration.name)).toEqual([
      'AddTokenReuseMarkers1794900000000',
      'AddFamilies1795000000000',
      'AddConnections1795100000000',
      'ClearFamilyInvitations1795200000000',
      'AddMemberConnections1795300000000',
    ]);
    expect(
      await migrated.query(
        'SELECT id, family_id, grace_used_at FROM refresh_tokens',
      ),
    ).toEqual([{ id: 'rt1', family_id: 'f1', grace_used_at: null }]);
    expect(
      await migrated.query(
        'SELECT code_hash, used, reused_at FROM authorization_codes',
      ),
    ).toEqual([{ code_hash: 'c1', used: 1, reused_at: null }]);
    expect(
      (await migrated.driver.createSchemaBuilder().log()).upQueries,
    ).toEqual([]);
    await migrated.destroy();
  });

  describe('families (additive)', () => {
    // The entity set of the previous release: the image a rollback would start.
    const PREVIOUS_ENTITIES = [
      UserOrmEntity,
      ClientOrmEntity,
      ClientAccessOrmEntity,
      AuthorizationCodeOrmEntity,
      RefreshTokenOrmEntity,
      MagicLinkTokenOrmEntity,
    ];

    async function previousRelease(file: string): Promise<DataSource> {
      const before = new DataSource({
        type: 'better-sqlite3',
        database: file,
        migrations: [
          InitialSchema1794400000000,
          AddClientWebhookSecrets1794600000000,
          AddUserSessionVersion1794700000000,
          AddRefreshTokenFamilies1794800000000,
          AddTokenReuseMarkers1794900000000,
        ],
      });
      await before.initialize();
      await before.runMigrations();
      return before;
    }

    const columnsOf = async (ds: DataSource, table: string) =>
      (await ds.query<{ name: string }[]>(`PRAGMA table_info("${table}")`)).map(
        (column) => column.name,
      );

    it('adds tables only: no column of an existing table changes, rows are kept', async () => {
      const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'prod.sqlite');
      const before = await previousRelease(file);
      await before.query(
        "INSERT INTO users (id, email, name, is_admin, created_at) VALUES ('u1', 'a@example.com', 'Alice', 1, datetime('now'))",
      );
      const existing = [
        'users',
        'clients',
        'client_access',
        'authorization_codes',
        'refresh_tokens',
        'magic_link_tokens',
      ];
      const columnsBefore = await Promise.all(
        existing.map((table) => columnsOf(before, table)),
      );
      await before.destroy();

      const migrated = dataSource(file);
      await migrated.initialize();
      await migrated.runMigrations();

      expect(
        await Promise.all(existing.map((table) => columnsOf(migrated, table))),
      ).toEqual(columnsBefore);
      expect(await migrated.query('SELECT id FROM users')).toEqual([
        { id: 'u1' },
      ]);
      expect(
        (await migrated.driver.createSchemaBuilder().log()).upQueries,
      ).toEqual([]);
      await migrated.destroy();
    });

    it('lets the previous entity set start on the migrated database (SchemaGuard)', async () => {
      const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'prod.sqlite');
      await (await previousRelease(file)).destroy();
      const migrated = dataSource(file);
      await migrated.initialize();
      await migrated.runMigrations();
      await migrated.query(
        "INSERT INTO users (id, email, name, is_admin, created_at) VALUES ('u1', 'a@example.com', 'Alice', 1, datetime('now'))",
      );
      await migrated.query(
        "INSERT INTO families (id, name) VALUES ('f1', 'Dupont')",
      );
      await migrated.destroy();

      const rolledBack = new DataSource({
        type: 'better-sqlite3',
        database: file,
        entities: PREVIOUS_ENTITIES,
        migrations: [
          InitialSchema1794400000000,
          AddClientWebhookSecrets1794600000000,
          AddUserSessionVersion1794700000000,
          AddRefreshTokenFamilies1794800000000,
          AddTokenReuseMarkers1794900000000,
        ],
        synchronize: false,
      });
      await rolledBack.initialize();
      await rolledBack.runMigrations();

      await expect(
        new SchemaGuard(rolledBack).onModuleInit(),
      ).resolves.toBeUndefined();
      await rolledBack.destroy();
    });

    describe('ON DELETE CASCADE really cascades under SQLite', () => {
      async function seeded(): Promise<DataSource> {
        const ds = dataSource(':memory:');
        await ds.initialize();
        await ds.runMigrations();
        for (const id of ['u1', 'u2']) {
          await ds.query(
            "INSERT INTO users (id, email, name, is_admin, created_at) VALUES (?, ?, 'X', 0, datetime('now'))",
            [id, `${id}@example.com`],
          );
        }
        await ds.query(
          "INSERT INTO clients (id, name, client_secret_hash, redirect_uris, created_at) VALUES ('app', 'App', 'h', '[]', datetime('now'))",
        );
        await ds.query("INSERT INTO families (id, name) VALUES ('f1', 'A')");
        await ds.query(
          "INSERT INTO family_members (user_id, family_id, role) VALUES ('u1', 'f1', 'owner'), ('u2', 'f1', 'adult')",
        );
        await ds.query(
          "INSERT INTO family_invitations (id, family_id, email, name, role, invited_by_user_id, status, created_at, expires_at) VALUES ('i1', 'f1', 'a@b.c', 'N', 'child', 'u1', 'pending', datetime('now'), datetime('now'))",
        );
        await ds.query(
          "INSERT INTO client_families (family_id, client_id) VALUES ('f1', 'app')",
        );
        return ds;
      }
      const count = async (ds: DataSource, table: string) =>
        (
          await ds.query<{ n: number }[]>(
            `SELECT COUNT(*) AS n FROM "${table}"`,
          )
        )[0].n;

      it('enforces foreign keys: no member of an unknown family', async () => {
        const ds = await seeded();
        await expect(
          ds.query(
            "INSERT INTO family_members (user_id, family_id, role) VALUES ('ghost', 'f1', 'adult')",
          ),
        ).rejects.toThrow(/FOREIGN KEY/);
        await ds.destroy();
      });

      it('deleting a family removes its members, attachments and the rows of the old invitations table', async () => {
        const ds = await seeded();
        await ds.query("DELETE FROM families WHERE id = 'f1'");
        expect(await count(ds, 'family_members')).toBe(0);
        expect(await count(ds, 'family_invitations')).toBe(0);
        expect(await count(ds, 'client_families')).toBe(0);
        expect(await count(ds, 'users')).toBe(2);
        await ds.destroy();
      });

      it('deleting a client removes its attachments only', async () => {
        const ds = await seeded();
        await ds.query("DELETE FROM clients WHERE id = 'app'");
        expect(await count(ds, 'client_families')).toBe(0);
        expect(await count(ds, 'family_members')).toBe(2);
        await ds.destroy();
      });

      it('deleting a user removes their membership only', async () => {
        const ds = await seeded();
        await ds.query("DELETE FROM users WHERE id = 'u2'");
        expect(await count(ds, 'family_members')).toBe(1);
        expect(await count(ds, 'families')).toBe(1);
        await ds.destroy();
      });

      it('a user cannot belong to two families', async () => {
        const ds = await seeded();
        await ds.query("INSERT INTO families (id, name) VALUES ('f2', 'B')");
        await expect(
          ds.query(
            "INSERT INTO family_members (user_id, family_id, role) VALUES ('u1', 'f2', 'adult')",
          ),
        ).rejects.toThrow(/UNIQUE/);
        await ds.destroy();
      });
    });
  });

  describe('connections (additive)', () => {
    const FAMILIES_RELEASE_ENTITIES = [
      UserOrmEntity,
      ClientOrmEntity,
      ClientAccessOrmEntity,
      AuthorizationCodeOrmEntity,
      RefreshTokenOrmEntity,
      MagicLinkTokenOrmEntity,
      FamilyOrmEntity,
      FamilyMemberOrmEntity,
      FamilyInvitationOrmEntity,
      ClientFamilyOrmEntity,
    ];
    const FAMILIES_RELEASE_MIGRATIONS = [
      InitialSchema1794400000000,
      AddClientWebhookSecrets1794600000000,
      AddUserSessionVersion1794700000000,
      AddRefreshTokenFamilies1794800000000,
      AddTokenReuseMarkers1794900000000,
      AddFamilies1795000000000,
    ];

    it('adds tables only: every column of the families release is unchanged and rows are kept', async () => {
      const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'prod.sqlite');
      const before = new DataSource({
        type: 'better-sqlite3',
        database: file,
        migrations: FAMILIES_RELEASE_MIGRATIONS,
      });
      await before.initialize();
      await before.runMigrations();
      await before.query(
        "INSERT INTO families (id, name) VALUES ('f1', 'Dupont')",
      );
      const tables = [
        'users',
        'clients',
        'client_access',
        'authorization_codes',
        'refresh_tokens',
        'magic_link_tokens',
        'families',
        'family_members',
        'family_invitations',
        'client_families',
      ];
      const columns = async (ds: DataSource) =>
        Promise.all(
          tables.map(async (table) =>
            (
              await ds.query<{ name: string }[]>(
                `PRAGMA table_info("${table}")`,
              )
            ).map((column) => column.name),
          ),
        );
      const columnsBefore = await columns(before);
      await before.destroy();

      const migrated = dataSource(file);
      await migrated.initialize();
      await migrated.runMigrations();

      expect(await columns(migrated)).toEqual(columnsBefore);
      expect(await migrated.query('SELECT id FROM families')).toEqual([
        { id: 'f1' },
      ]);
      await migrated.destroy();
    });

    it.each([
      ['the families release', FAMILIES_RELEASE_ENTITIES],
      [
        'the release before families',
        [
          UserOrmEntity,
          ClientOrmEntity,
          ClientAccessOrmEntity,
          AuthorizationCodeOrmEntity,
          RefreshTokenOrmEntity,
          MagicLinkTokenOrmEntity,
        ],
      ],
    ])(
      'lets the entity set of %s start on the migrated database (SchemaGuard)',
      async (_name, entities) => {
        const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'prod.sqlite');
        const migrated = dataSource(file);
        await migrated.initialize();
        await migrated.runMigrations();
        await migrated.query(
          "INSERT INTO families (id, name) VALUES ('f1', 'Dupont')",
        );
        await migrated.query(
          "INSERT INTO connections (id, family_id, provider, status, encrypted_secret, created_at) VALUES ('c1', 'f1', 'google', 'connected', 'v1.x', datetime('now'))",
        );
        await migrated.destroy();

        const rolledBack = new DataSource({
          type: 'better-sqlite3',
          database: file,
          entities,
          migrations: FAMILIES_RELEASE_MIGRATIONS,
          synchronize: false,
        });
        await rolledBack.initialize();
        await rolledBack.runMigrations();

        await expect(
          new SchemaGuard(rolledBack).onModuleInit(),
        ).resolves.toBeUndefined();
        await rolledBack.destroy();
      },
    );

    describe('under SQLite', () => {
      async function seeded(): Promise<DataSource> {
        const ds = dataSource(':memory:');
        await ds.initialize();
        await ds.runMigrations();
        await ds.query("INSERT INTO families (id, name) VALUES ('f1', 'A')");
        await ds.query(
          "INSERT INTO clients (id, name, client_secret_hash, redirect_uris, created_at) VALUES ('app', 'App', 'h', '[]', datetime('now'))",
        );
        await ds.query(
          "INSERT INTO connections (id, family_id, provider, status, encrypted_secret, created_at) VALUES ('c1', 'f1', 'google', 'connected', 'v1.x', datetime('now'))",
        );
        await ds.query(
          "INSERT INTO client_connections (client_id, capability) VALUES ('app', 'google-calendar.events')",
        );
        return ds;
      }
      const count = async (ds: DataSource, table: string) =>
        (
          await ds.query<{ n: number }[]>(
            `SELECT COUNT(*) AS n FROM "${table}"`,
          )
        )[0].n;

      it('deleting a family deletes its connections', async () => {
        const ds = await seeded();
        await ds.query("DELETE FROM families WHERE id = 'f1'");
        expect(await count(ds, 'connections')).toBe(0);
        await ds.destroy();
      });

      it('deleting a client deletes its permissions', async () => {
        const ds = await seeded();
        await ds.query("DELETE FROM clients WHERE id = 'app'");
        expect(await count(ds, 'client_connections')).toBe(0);
        await ds.destroy();
      });

      it('enforces foreign keys and one connection per family and provider', async () => {
        const ds = await seeded();
        await expect(
          ds.query(
            "INSERT INTO connections (id, family_id, provider, status, encrypted_secret, created_at) VALUES ('c2', 'ghost', 'google', 'connected', 'x', datetime('now'))",
          ),
        ).rejects.toThrow(/FOREIGN KEY/);
        await expect(
          ds.query(
            "INSERT INTO connections (id, family_id, provider, status, encrypted_secret, created_at) VALUES ('c3', 'f1', 'google', 'connected', 'x', datetime('now'))",
          ),
        ).rejects.toThrow(/UNIQUE/);
        await expect(
          ds.query(
            "INSERT INTO client_connections (client_id, capability) VALUES ('ghost', 'google-calendar.events')",
          ),
        ).rejects.toThrow(/FOREIGN KEY/);
        await ds.destroy();
      });
    });
  });

  describe('family invitations are cleared, their table stays', () => {
    const migrationsBefore = [
      InitialSchema1794400000000,
      AddClientWebhookSecrets1794600000000,
      AddUserSessionVersion1794700000000,
      AddRefreshTokenFamilies1794800000000,
      AddTokenReuseMarkers1794900000000,
      AddFamilies1795000000000,
    ];

    it('deletes the pending rows and keeps the table and every other row', async () => {
      const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'prod.sqlite');
      const before = new DataSource({
        type: 'better-sqlite3',
        database: file,
        migrations: migrationsBefore,
      });
      await before.initialize();
      await before.runMigrations();
      await before.query("INSERT INTO families (id, name) VALUES ('f1', 'A')");
      await before.query(
        "INSERT INTO family_invitations (id, family_id, email, name, role, invited_by_user_id, status, created_at, expires_at) VALUES ('i1', 'f1', 'a@b.c', 'N', 'child', 'u1', 'pending', datetime('now'), datetime('now'))",
      );
      await before.destroy();

      const migrated = dataSource(file);
      await migrated.initialize();
      const applied = await migrated.runMigrations();

      expect(applied.map((migration) => migration.name)).toContain(
        'ClearFamilyInvitations1795200000000',
      );
      expect(
        await migrated.query('SELECT COUNT(*) AS n FROM family_invitations'),
      ).toEqual([{ n: 0 }]);
      expect(await migrated.query('SELECT id FROM families')).toEqual([
        { id: 'f1' },
      ]);
      await migrated.destroy();
    });

    it('down does nothing and does not drop the table', async () => {
      const ds = dataSource(':memory:');
      await ds.initialize();
      await ds.runMigrations();

      await ds.undoLastMigration();

      expect(
        await ds.query('SELECT COUNT(*) AS n FROM family_invitations'),
      ).toEqual([{ n: 0 }]);
      await ds.destroy();
    });

    it('lets the previous entity set, which maps the table, start on the migrated database', async () => {
      const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'prod.sqlite');
      const migrated = dataSource(file);
      await migrated.initialize();
      await migrated.runMigrations();
      await migrated.destroy();

      const rolledBack = new DataSource({
        type: 'better-sqlite3',
        database: file,
        entities: [
          UserOrmEntity,
          ClientOrmEntity,
          ClientAccessOrmEntity,
          AuthorizationCodeOrmEntity,
          RefreshTokenOrmEntity,
          MagicLinkTokenOrmEntity,
          FamilyOrmEntity,
          FamilyMemberOrmEntity,
          FamilyInvitationOrmEntity,
          ClientFamilyOrmEntity,
        ],
        migrations: migrationsBefore,
        synchronize: false,
      });
      await rolledBack.initialize();

      await expect(
        new SchemaGuard(rolledBack).onModuleInit(),
      ).resolves.toBeUndefined();
      await rolledBack.destroy();
    });
  });

  describe('member connections (additive, bound to the membership)', () => {
    // The entity set of release 2.6.1: everything but the new table.
    const RELEASE_2_6_1_ENTITIES = [
      UserOrmEntity,
      ClientOrmEntity,
      ClientAccessOrmEntity,
      AuthorizationCodeOrmEntity,
      RefreshTokenOrmEntity,
      MagicLinkTokenOrmEntity,
      FamilyOrmEntity,
      FamilyMemberOrmEntity,
      ClientFamilyOrmEntity,
      ConnectionOrmEntity,
      ClientConnectionOrmEntity,
    ];

    async function seeded(): Promise<DataSource> {
      const ds = dataSource(':memory:');
      await ds.initialize();
      await ds.runMigrations();
      for (const id of ['u1', 'u2']) {
        await ds.query(
          "INSERT INTO users (id, email, name, is_admin, created_at) VALUES (?, ?, 'X', 0, datetime('now'))",
          [id, `${id}@example.com`],
        );
      }
      await ds.query("INSERT INTO families (id, name) VALUES ('f1', 'A')");
      await ds.query(
        "INSERT INTO family_members (user_id, family_id, role) VALUES ('u1', 'f1', 'owner'), ('u2', 'f1', 'child')",
      );
      await ds.query(
        "INSERT INTO member_connections (id, user_id, provider, status, encrypted_secret, created_at) VALUES ('m1', 'u2', 'google', 'connected', 'v1.x', datetime('now'))",
      );
      return ds;
    }
    const count = async (ds: DataSource) =>
      (
        await ds.query<{ n: number }[]>(
          'SELECT COUNT(*) AS n FROM member_connections',
        )
      )[0].n;

    it('removing the member deletes their connection, and only theirs', async () => {
      const ds = await seeded();
      await ds.query(
        "INSERT INTO member_connections (id, user_id, provider, status, encrypted_secret, created_at) VALUES ('m2', 'u1', 'google', 'connected', 'v1.y', datetime('now'))",
      );

      await ds.query("DELETE FROM family_members WHERE user_id = 'u2'");

      expect(await ds.query('SELECT id FROM member_connections')).toEqual([
        { id: 'm2' },
      ]);
      await ds.destroy();
    });

    it('dissolving the family deletes the connections of its members', async () => {
      const ds = await seeded();
      await ds.query("DELETE FROM families WHERE id = 'f1'");
      expect(await count(ds)).toBe(0);
      await ds.destroy();
    });

    it('a role change by UPDATE keeps the connection', async () => {
      const ds = await seeded();
      await ds.query(
        "UPDATE family_members SET role = 'adult' WHERE user_id = 'u2'",
      );
      expect(await count(ds)).toBe(1);
      await ds.destroy();
    });

    it('enforces the foreign key (a user with no family has none) and one connection per user and provider', async () => {
      const ds = await seeded();
      await ds.query(
        "INSERT INTO users (id, email, name, is_admin, created_at) VALUES ('u3', 'u3@example.com', 'X', 0, datetime('now'))",
      );
      await expect(
        ds.query(
          "INSERT INTO member_connections (id, user_id, provider, status, encrypted_secret, created_at) VALUES ('m3', 'u3', 'google', 'connected', 'x', datetime('now'))",
        ),
      ).rejects.toThrow(/FOREIGN KEY/);
      await expect(
        ds.query(
          "INSERT INTO member_connections (id, user_id, provider, status, encrypted_secret, created_at) VALUES ('m4', 'u2', 'google', 'connected', 'x', datetime('now'))",
        ),
      ).rejects.toThrow(/UNIQUE/);
      await ds.destroy();
    });

    it('adds a table only and lets the entity set of 2.6.1 start on the migrated database (cascade still plays)', async () => {
      const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'prod.sqlite');
      const migrated = dataSource(file);
      await migrated.initialize();
      await migrated.runMigrations();
      await migrated.destroy();

      const rolledBack = new DataSource({
        type: 'better-sqlite3',
        database: file,
        entities: RELEASE_2_6_1_ENTITIES,
        migrations: MIGRATIONS.slice(0, -1),
        synchronize: false,
      });
      await rolledBack.initialize();
      await rolledBack.runMigrations();
      await rolledBack.query(
        "INSERT INTO users (id, email, name, is_admin, created_at) VALUES ('u1', 'u1@example.com', 'X', 0, datetime('now'))",
      );
      await rolledBack.query(
        "INSERT INTO families (id, name) VALUES ('f1', 'A')",
      );
      await rolledBack.query(
        "INSERT INTO family_members (user_id, family_id, role) VALUES ('u1', 'f1', 'owner')",
      );
      await rolledBack.query(
        "INSERT INTO member_connections (id, user_id, provider, status, encrypted_secret, created_at) VALUES ('m1', 'u1', 'google', 'connected', 'x', datetime('now'))",
      );

      await expect(
        new SchemaGuard(rolledBack).onModuleInit(),
      ).resolves.toBeUndefined();
      await rolledBack.query("DELETE FROM families WHERE id = 'f1'");
      expect(
        await rolledBack.query('SELECT id FROM member_connections'),
      ).toEqual([]);
      await rolledBack.destroy();
    });
  });
});
