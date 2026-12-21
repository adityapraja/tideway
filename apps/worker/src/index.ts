import { ALLOWED_TRANSITIONS, DEPLOYMENT_STATUSES } from "@tideway/shared";

console.log("[worker] statuses:", DEPLOYMENT_STATUSES);
console.log("[worker] terminal (no transitions):",
  Object.entries(ALLOWED_TRANSITIONS)
    .filter(([, next]) => next.length === 0)
    .map(([status]) => status)
);
