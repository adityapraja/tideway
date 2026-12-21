import { createLogger } from "@tideway/shared";

const logger = createLogger("worker");

logger.info("worker started");

// Placeholder keep-alive loop until BullMQ queue consumption is added in Phase 3.
const keepAlive = setInterval(() => {}, 60_000);

let shuttingDown = false;
const shutdown = (signal: string): void => {
  if (shuttingDown) return;
  shuttingDown = true;

  logger.info("shutting down worker", { signal });
  clearInterval(keepAlive);
  logger.info("worker stopped");
  process.exit(0);
};

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
