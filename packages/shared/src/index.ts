export {
  DEPLOYMENT_STATUSES,
  ALLOWED_TRANSITIONS,
  RESERVED_SLUGS,
} from "./constants.js";

export type { DeploymentStatus } from "./constants.js";

export { createLogger } from "./logger.js";
export type { Logger, LogEntry, LogLevel } from "./logger.js";

export { createDatabaseClient, checkDatabaseHealth } from "./db.js";
export type { DatabaseClient, DatabasePoolConfig } from "./db.js";

export { canTransition } from "./state-machine.js";
export type {
  TransitionResult,
  TransitionDenialCode,
} from "./state-machine.js";

export { applyTransition, promoteToLive } from "./deployments.js";
export type {
  DeploymentRow,
  DeploymentTransitionEvent,
  TransitionEventHook,
  TransitionOutcome,
  PromoteToLiveOutcome,
  ApplyTransitionInput,
  PromoteToLiveInput,
} from "./deployments.js";
