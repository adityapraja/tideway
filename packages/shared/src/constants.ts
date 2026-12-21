// Exact deployment status names from docs/DESIGN.md (Section 4).
export const DEPLOYMENT_STATUSES = [
  "queued",
  "building",
  "deploying",
  "live",
  "failed",
  "cancelled",
  "superseded",
] as const;

export type DeploymentStatus = (typeof DEPLOYMENT_STATUSES)[number];

// Allowed state transitions as pure data (no transition logic yet; Phase 1 reads this table).
export const ALLOWED_TRANSITIONS: Record<
  DeploymentStatus,
  readonly DeploymentStatus[]
> = {
  queued: ["building", "deploying", "cancelled", "failed"],
  building: ["deploying", "failed", "cancelled"],
  deploying: ["live", "failed"],
  live: ["superseded"],
  failed: [],
  cancelled: [],
  superseded: [],
};

// Reserved project slugs from docs/DESIGN.md (Section 3).
export const RESERVED_SLUGS = [
  "api",
  "app",
  "dashboard",
  "admin",
  "www",
  "traefik",
  "proxy",
  "docs",
  "status",
  "metrics",
  "grafana",
  "prometheus",
  "redis",
  "postgres",
  "db",
  "mail",
  "auth",
  "login",
  "static",
  "assets",
  "cdn",
  "webhook",
  "webhooks",
  "health",
  "internal",
  "system",
  "tideway",
] as const;
