import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const MIGRATIONS_DIR = dirname(fileURLToPath(import.meta.url));
const UP_MARKER = "-- migrate:up";
const DOWN_MARKER = "-- migrate:down";

function parseMigration(sql, filename) {
  const upIndex = sql.indexOf(UP_MARKER);
  const downIndex = sql.indexOf(DOWN_MARKER);

  if (upIndex === -1 || downIndex === -1 || downIndex <= upIndex) {
    throw new Error(
      `Migration ${filename} must contain '${UP_MARKER}' followed by '${DOWN_MARKER}'`
    );
  }

  return {
    up: sql.slice(upIndex + UP_MARKER.length, downIndex).trim(),
    down: sql.slice(downIndex + DOWN_MARKER.length).trim(),
  };
}

async function listMigrationFiles() {
  const entries = await readdir(MIGRATIONS_DIR);
  return entries.filter((name) => name.endsWith(".sql")).sort();
}

async function ensureMigrationsTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    );
  `);
}

async function getAppliedVersions(client) {
  const result = await client.query(
    "SELECT version, applied_at FROM schema_migrations ORDER BY version ASC"
  );
  return result.rows;
}

async function run() {
  const command = process.argv[2];
  if (!command || !["up", "down", "status"].includes(command)) {
    console.error("Usage: node infra/migrations/migrate.mjs <up|down|status>");
    process.exit(1);
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error("DATABASE_URL is required");
    process.exit(1);
  }

  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();

  try {
    await ensureMigrationsTable(client);
    const files = await listMigrationFiles();
    const appliedRows = await getAppliedVersions(client);
    const appliedSet = new Set(appliedRows.map((row) => row.version));

    if (command === "status") {
      for (const file of files) {
        const state = appliedSet.has(file) ? "applied" : "pending";
        console.log(`[${state}] ${file}`);
      }
      return;
    }

    if (command === "up") {
      const pending = files.filter((file) => !appliedSet.has(file));
      if (pending.length === 0) {
        console.log("No pending migrations.");
        return;
      }

      for (const file of pending) {
        const raw = await readFile(join(MIGRATIONS_DIR, file), "utf8");
        const { up } = parseMigration(raw, file);

        await client.query("BEGIN");
        try {
          await client.query(up);
          await client.query(
            "INSERT INTO schema_migrations (version) VALUES ($1)",
            [file]
          );
          await client.query("COMMIT");
          console.log(`Applied: ${file}`);
        } catch (err) {
          await client.query("ROLLBACK");
          throw new Error(`Failed applying ${file}: ${err.message}`, {
            cause: err,
          });
        }
      }
      return;
    }

    if (command === "down") {
      if (appliedRows.length === 0) {
        console.log("No applied migrations to roll back.");
        return;
      }

      const latest = appliedRows[appliedRows.length - 1].version;
      const raw = await readFile(join(MIGRATIONS_DIR, latest), "utf8");
      const { down } = parseMigration(raw, latest);

      await client.query("BEGIN");
      try {
        await client.query(down);
        await client.query("DELETE FROM schema_migrations WHERE version = $1", [
          latest,
        ]);
        await client.query("COMMIT");
        console.log(`Rolled back: ${latest}`);
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(`Failed rolling back ${latest}: ${err.message}`, {
          cause: err,
        });
      }
    }
  } finally {
    await client.end();
  }
}

run().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
