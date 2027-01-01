# Tideway — Architecture Overview

A high-level, accurate map of Tideway as a self-hosted mini deployment platform (`GitHub push → build → isolated container → live URL`).

For full ADRs and product requirements, see [PRD.md](PRD.md), [ARD.md](ARD.md), [DESIGN.md](DESIGN.md), and [adr/0002-database-tooling-drizzle.md](adr/0002-database-tooling-drizzle.md).

---

## 1. System Diagram

```mermaid
flowchart LR
  User["Browser / Developer"]
  GitHub["GitHub (OAuth & Webhooks)"]

  subgraph Host["Single Host (Docker Engine)"]
    subgraph Platform["tideway-platform (trusted internal network)"]
      Dashboard["apps/dashboard (Next.js 16)"]
      API["apps/api (Express)"]
      Worker["apps/worker (Node.js)"]
      Postgres[("Postgres 19")]
      Redis[("Redis 8 (BullMQ + logs)")]
    end

    subgraph Runtime["tideway-runtime (isolated apps network)"]
      Traefik["Traefik v3.8 (:80)"]
      AppA["User Container A (:3000)"]
      AppB["User Container B (:3000)"]
    end
  end

  User --> Dashboard
  User -->|"http://<slug>.<base-domain>"| Traefik
  GitHub -->|"POST /webhooks/github (HMAC)"| API
  Dashboard --> API
  API --> Postgres
  API --> Redis
  Worker --> Redis
  Worker --> Postgres
  Worker -->|"Build & run containers"| AppA
  Traefik -->|"Label discovery (:ro socket)"| AppA
  Traefik --> AppB
```

**Security invariant:** User containers live strictly on `tideway-runtime` and have **no network route** to Postgres, Redis, the API, or the Worker on `tideway-platform` (ADR-009).

---

## 2. Monorepo Structure & Boundary Rule

Managed with **pnpm workspaces** (`pnpm-workspace.yaml`) and strict TypeScript (`tsconfig.base.json`):

```text
apps/dashboard     Next.js 16 App Router UI
apps/api           Thin Express API (never builds or runs containers)
apps/worker        Build, deploy, health-check, cleanup & AI pipeline
packages/shared    Constants, types, logger, DB pool factory, state machine
infra/             Docker Compose stack & numbered SQL migrations (001–006)
.github/workflows/ CI (lint, typecheck, build, unit tests, Postgres integration tests, compose check)
docs/              PRD, ARD, DESIGN, ARCHITECTURE, TODO, ADRs
```

**Boundary rule (enforced by ESLint `no-restricted-imports` in `eslint.config.mjs`):**
- Apps (`dashboard`, `api`, `worker`) **may** import from `@tideway/shared`.
- Apps **must never** import from each other.
- `packages/shared` **must never** import from any app.

---

## 3. Trust Zones

| Zone | Components | Rules |
|---|---|---|
| **Trusted** | `api`, `worker`, `dashboard`, Postgres, Redis | Live on `tideway-platform`; secrets injected via env vars. |
| **Semi-trusted** | GitHub webhooks & OAuth | Verified via raw-body HMAC (constant-time compare) + delivery-ID idempotency. |
| **Untrusted** | User repos & user containers | Isolated on `tideway-runtime`; no Docker socket, no host mounts, no `--privileged`, non-root, dropped capabilities, read-only root + `/tmp` `tmpfs`, CPU/RAM/PID limits. |

*(Traefik mounts `/var/run/docker.sock` **read-only** `:ro` to watch container labels and uses `exposedbydefault=false`, ADR-003.)*

---

## 4. Deployment Lifecycle (State Machine)

All status changes must go through `applyTransition` or `promoteToLive` in `packages/shared/src/deployments.ts` (Hard Rule #1, ADR-007, ADR-008):

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> building
  queued --> deploying: rollback (skips build)
  queued --> cancelled
  queued --> failed
  building --> deploying
  building --> cancelled
  building --> failed
  deploying --> live: promoteToLive (atomic tx)
  deploying --> failed
  live --> superseded: replaced by new live
  failed --> [*]
  cancelled --> [*]
  superseded --> [*]
```

**Three layers of defense for status integrity:**
1. **Pure rule check (`canTransition`):** Table-driven (`ALLOWED_TRANSITIONS`), zero I/O, returns machine-readable denial codes.
2. **Conditional DB update (`applyTransition`):** Single atomic `UPDATE deployments SET ... WHERE id = $1 AND status = $from RETURNING *` so racing callers yield exactly one winner and `"lost_race"` for losers.
3. **Database constraints & transactions:** `CHECK` constraint limits `status` to the 7 exact values; `promoteToLive` runs `live → superseded` and `deploying → live` in one transaction; partial unique index `idx_deployments_one_live_per_project` guarantees at most **one** `live` deployment per project at any time.

---

## 5. Data Model (Postgres 19)

| Table | Purpose | Key Constraints / Indexes |
|---|---|---|
| `users` | GitHub identity, role, disable flag | `UNIQUE(github_id)`, `CHECK(role IN ('developer','operator'))` |
| `projects` | Connected repo, branch, immutable slug, retention | `UNIQUE(slug)`, slug format `CHECK`, `FK owner_id RESTRICT`, `retention_count >= 1` |
| `env_vars` | Encrypted per-project runtime secrets | `UNIQUE(project_id, key)`, `FK project_id CASCADE` |
| `deployments` | Build/deploy/rollback records & timestamps | `CHECK(status)`, `CHECK(type)`, partial `UNIQUE(project_id) WHERE status='live'`, history/recovery/dedupe indexes |
| `webhook_deliveries` | Seen GitHub delivery IDs (replay protection) | `PRIMARY KEY(delivery_id)`, `FK project_id SET NULL` |
| `log_archive` | Final redacted build logs from Redis | `PRIMARY KEY/FK(deployment_id) CASCADE`, `CHECK(line_count >= 0)` |

---

## 6. Key Planned Data Flows

### Deploy flow (push → live URL)
1. GitHub sends webhook → `api` verifies HMAC, dedupes `delivery_id`, inserts `queued` deployment, enqueues BullMQ job.
2. `worker` transitions `queued → building`, shallow-clones repo, builds image (`tideway/<slug>:<deploymentId>`), streams redacted logs to Redis list + pub/sub.
3. `worker` transitions `building → deploying`, starts container on `tideway-runtime` with limits and Traefik labels (`port 3000`).
4. `worker` polls `GET /` until `< 500` (2s interval, 60s deadline).
5. On healthy: `promoteToLive` atomically marks new `live` and old `superseded`, drains and stops old container. On failure: removes new container, marks `failed` with reason, keeps old container serving.

### Log streaming (ADR-006)
- Worker assigns monotonic sequence numbers, appends each redacted line to `tideway:logs:<deploymentId>`, and publishes to `tideway:logs:<deploymentId>:channel`.
- API SSE endpoint subscribes first, reads history, and streams only live lines with `seq > historyTail`.
- On completion, logs are archived to `log_archive` and Redis keys get a TTL.

### Failure explanation (ADR-012)
- Advisory only: takes redacted, truncated log tail with a short timeout; if the LLM fails or is disabled (`AI_PROVIDER=none`), the raw error still displays cleanly.

---

## 7. Build Status (Honest Snapshot)

**Implemented & tested:**
- Phase 0: Monorepo layout, `DESIGN.md` contract (including verified Traefik `v3.8` labels), `.env.example`, Compose stack (`postgres:19-alpine`, `redis:8-alpine`, `traefik:v3.8`), ESLint boundary rules, Prettier, GitHub Actions CI.
- Phase 1 (Steps 1–8): Drizzle + `pg` decision (ADR-0002), 6 SQL migrations + transactional `migrate.mjs` runner, shared `pg.Pool` + Drizzle client, API liveness/readiness health endpoints, pure `canTransition` (49-pair tests + cycle/terminal graph check), `applyTransition` & transactional `promoteToLive`, 9 real-Postgres integration tests (running in CI).

**Next / planned:**
- Phase 1 (Steps 9–11): Slug & repo URL validators, project/deployment/webhook data functions, seed script, wrap-up.
- Phases 2–9: OAuth & webhooks, BullMQ worker pipeline, zero-downtime Traefik swaps & rollback, SSE logs & dashboard UI, container security hardening & attack suite, AI failure explainer, Prometheus/Grafana observability, VM deployment.
