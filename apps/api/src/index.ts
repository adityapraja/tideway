import express from "express";
import {
  checkDatabaseHealth,
  createDatabaseClient,
  createLogger,
} from "@tideway/shared";
import { loadConfig } from "./config.js";

const logger = createLogger("api");
const config = loadConfig();
const database = createDatabaseClient({
  connectionString: config.DATABASE_URL,
});

// Log unexpected errors on idle pool clients so they never crash the process silently.
database.pool.on("error", (err) => {
  logger.error("unexpected postgres pool error", { error: err.message });
});

const app = express();

// Liveness: is the Node.js process itself alive and responsive?
app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok" });
});
app.get("/health/live", (_req, res) => {
  res.status(200).json({ status: "ok" });
});

// Readiness: can this API reach its dependencies (Postgres) to serve real requests?
app.get("/health/ready", async (_req, res) => {
  const dbHealthy = await checkDatabaseHealth(database.pool);
  if (!dbHealthy) {
    res.status(503).json({ status: "degraded", db: "unreachable" });
    return;
  }
  res.status(200).json({ status: "ok", db: "ok" });
});

const server = app.listen(config.API_PORT, () => {
  logger.info("api started", { port: config.API_PORT });
});

let shuttingDown = false;
const shutdown = (signal: string): void => {
  if (shuttingDown) return;
  shuttingDown = true;

  logger.info("shutting down api", { signal });

  // Safety valve: force exit if in-flight requests or queries hang past 10s.
  const forceExitTimer = setTimeout(() => {
    logger.error("forced shutdown after timeout");
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  server.close(async () => {
    try {
      await database.close();
      logger.info("api stopped");
      process.exit(0);
    } catch (err) {
      logger.error("error closing database pool", {
        error: err instanceof Error ? err.message : String(err),
      });
      process.exit(1);
    }
  });
};

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
