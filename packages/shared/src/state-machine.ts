import {
  ALLOWED_TRANSITIONS,
  DEPLOYMENT_STATUSES,
  type DeploymentStatus,
} from "./constants.js";

export type TransitionDenialCode =
  | "UNKNOWN_FROM_STATUS"
  | "UNKNOWN_TO_STATUS"
  | "SAME_STATUS"
  | "TERMINAL_STATUS"
  | "TRANSITION_NOT_ALLOWED";

export type TransitionResult =
  | {
      allowed: true;
      code: "OK";
    }
  | {
      allowed: false;
      code: TransitionDenialCode;
      message: string;
    };

const VALID_STATUS_SET = new Set<string>(DEPLOYMENT_STATUSES);

function isKnownStatus(value: string): value is DeploymentStatus {
  return VALID_STATUS_SET.has(value);
}

// Pure decision function: reads ALLOWED_TRANSITIONS as data (no DB, no I/O, no side effects).
export function canTransition(from: string, to: string): TransitionResult {
  if (!isKnownStatus(from)) {
    return {
      allowed: false,
      code: "UNKNOWN_FROM_STATUS",
      message: `Unknown source status: "${from}"`,
    };
  }

  if (!isKnownStatus(to)) {
    return {
      allowed: false,
      code: "UNKNOWN_TO_STATUS",
      message: `Unknown target status: "${to}"`,
    };
  }

  if (from === to) {
    return {
      allowed: false,
      code: "SAME_STATUS",
      message: `Cannot transition from "${from}" to the same status`,
    };
  }

  const allowedNext = ALLOWED_TRANSITIONS[from];

  if (allowedNext.length === 0) {
    return {
      allowed: false,
      code: "TERMINAL_STATUS",
      message: `Status "${from}" is terminal and cannot transition to "${to}"`,
    };
  }

  if (!allowedNext.includes(to)) {
    return {
      allowed: false,
      code: "TRANSITION_NOT_ALLOWED",
      message: `Transition from "${from}" to "${to}" is not allowed`,
    };
  }

  return {
    allowed: true,
    code: "OK",
  };
}
