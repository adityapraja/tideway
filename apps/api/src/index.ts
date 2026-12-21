import {
  ALLOWED_TRANSITIONS,
  DEPLOYMENT_STATUSES,
  RESERVED_SLUGS,
} from "@tideway/shared";

console.log("[api] statuses:", DEPLOYMENT_STATUSES);
console.log("[api] allowed from queued:", ALLOWED_TRANSITIONS.queued);
console.log("[api] reserved slugs count:", RESERVED_SLUGS.length);
console.log("[api] includes 'tideway'?", RESERVED_SLUGS.includes("tideway"));
