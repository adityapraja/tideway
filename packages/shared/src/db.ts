import pg from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";

export interface DatabasePoolConfig {
  connectionString: string;
  maxConnections?: number;
  idleTimeoutMillis?: number;
  connectionTimeoutMillis?: number;
  statementTimeoutMillis?: number;
}

export interface DatabaseClient {
  pool: pg.Pool;
  db: NodePgDatabase;
  close: () => Promise<void>;
}

// Shared pool + Drizzle factory (both api and worker need Postgres; ADR-0002).
// Takes validated config as input instead of reading process.env directly.
export function createDatabaseClient(
  config: DatabasePoolConfig
): DatabaseClient {
  const pool = new pg.Pool({
    connectionString: config.connectionString,
    // Max open connections per process (small default protects free-tier Postgres limits).
    max: config.maxConnections ?? 10,
    // Close unused extra connections after 30s of idleness.
    idleTimeoutMillis: config.idleTimeoutMillis ?? 30_000,
    // Fail fast in 5s if Postgres is down or all connections are busy.
    connectionTimeoutMillis: config.connectionTimeoutMillis ?? 5_000,
    // Ask Postgres to cancel any single query running longer than 10s.
    statement_timeout: config.statementTimeoutMillis ?? 10_000,
  });

  const db = drizzle(pool);

  return {
    pool,
    db,
    close: async () => {
      await pool.end();
    },
  };
}

// Lightweight connectivity check used by readiness endpoints.
export async function checkDatabaseHealth(
  pool: pg.Pool,
  timeoutMs = 2_000
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const queryPromise = pool.query("SELECT 1");
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error("Database health check timed out")),
        timeoutMs
      );
    });
    await Promise.race([queryPromise, timeoutPromise]);
    return true;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
