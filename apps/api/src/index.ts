import express from "express";
import { createLogger } from "@tideway/shared";
import { loadConfig } from "./config.js";

const logger = createLogger("api");
const config = loadConfig();

const app = express();

app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok" });
});

const server = app.listen(config.API_PORT, () => {
  logger.info("api started", { port: config.API_PORT });
});

const shutdown = (signal: string): void => {
  logger.info("shutting down api", { signal });
  server.close(() => {
    logger.info("api stopped");
    process.exit(0);
  });
};

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
