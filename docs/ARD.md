# ARD: Architecture and Decision Records

Status: Draft v1. Each decision records context, options, choice, and consequences, so you can defend it in interviews.

## 1. System Overview

Components:
- **Dashboard (Next.js):** UI for projects, deployments, logs.
- **API (Express):** auth, project CRUD, webhook receiver, log streaming endpoint. Never builds anything itself.
- **Queue (Redis + BullMQ):** decouples intake from heavy work.
- **Worker (Node):** executes the build pipeline and talks to the Docker engine.
- **Database (Postgres):** projects, deployments, users, encrypted env vars.
- **Proxy (Traefik):** routes by hostname using container labels.
- **Runtime network:** isolated network holding only user containers and the proxy.
- **Observability:** Prometheus, Grafana, structured logs.
- **AI adapter:** small module calling a free LLM provider.

Data flow (happy path):
1. Push to GitHub, webhook hits API.
2. API verifies signature, dedupes delivery, creates deployment (queued), enqueues job.
3. Worker picks job, moves to building, clones, builds image, streaming logs to Redis.
4. Worker starts new container with limits and routing labels, moves to deploying.
5. Worker health-checks new container. On success: marks live, retires the previous live deployment (superseded). On failure: marks failed, keeps old one serving.
6. Dashboard shows state and logs via SSE.

Trust zones:
- **Trusted:** API, worker, Postgres, Redis, dashboard.
- **Semi-trusted:** GitHub (verified by signature).
- **Untrusted:** everything inside user repos and user containers.

## 2. Decision Records

### ADR-001: Monorepo with three apps
- Context: one developer, shared types and constants.
- Options: polyrepo vs monorepo.
- Decision: monorepo (dashboard, api, worker, infra).
- Consequences: simpler CI and shared validation; need clear boundaries so apps do not import each other's internals.

### ADR-002: Docker engine on a single host, not Kubernetes
- Context: free VM, one operator, goal is to show platform fundamentals.
- Options: Docker on one host; k3s; Nomad.
- Decision: Docker on one host.
- Consequences: simple and cheap; no multi-node scheduling. Document k3s as a future path.

### ADR-003: Traefik with Docker-label discovery
- Context: routes must appear and disappear automatically as containers do.
- Options: Nginx with config regeneration and reloads; Caddy with API; Traefik labels.
- Decision: Traefik labels.
- Consequences: no config files to rewrite; proxy needs read-only access to the Docker socket (a sensitive privilege, mitigated by keeping the proxy minimal and on its own network).

### ADR-004: Queue with BullMQ on Redis
- Context: builds are slow and must not block HTTP.
- Options: in-process async; Postgres-backed queue; BullMQ; Kafka.
- Decision: BullMQ.
- Consequences: gives concurrency control, delayed retries, job events. Adds Redis as a dependency (already needed for log pub/sub).

### ADR-005: SSE for log streaming, not WebSockets
- Context: logs are one-way server to client.
- Decision: SSE with replay buffer.
- Consequences: simpler, auto-reconnect, works through proxies. Client cannot send messages on the same channel (not needed).

### ADR-006: Log pipeline = append list for history + pub/sub for live
- Context: late viewers need history; live viewers need low latency.
- Decision: each line is appended to a per-deployment list and published on a channel. A client first reads the list, then subscribes.
- Gap/duplicate risk: lines arriving between read and subscribe. Resolution: every line has a monotonically increasing sequence number; the client dedupes by sequence and the server subscribes first, then reads history, then discards any live lines with a sequence at or below the history tail.
- Consequences: logs expire after a TTL; final logs are archived to Postgres when the deployment finishes.

### ADR-007: Deployment state machine is the single source of truth
- Decision: one function validates and applies every transition, using a conditional database update (only update if current status matches expected). Illegal transitions are rejected.
- Consequences: prevents races between worker, rollback, and cancel actions.

### ADR-008: Blue/green on one host for zero downtime
- Decision: start new container alongside old, health check, then switch. Because routing is label-based, the switch is done by having both exist briefly under the same router, then removing the old one only after new is healthy.
- Alternative considered: stop-then-start (simple, but downtime).
- Consequences: needs headroom for two containers per project during deploys; worker limits concurrency to protect memory.

### ADR-009: Isolation model for untrusted code
- Decision: defense in depth: resource limits, non-root user, dropped capabilities, read-only root filesystem where possible, no host mounts, isolated network with no route to Postgres or Redis, build timeout, allowlisted users.
- Known gap: containers share the host kernel. Stronger options (gVisor, rootless Docker, Firecracker) are documented as future work.
- Builds are riskier than runtime: building runs arbitrary Dockerfile instructions. Mitigation: build timeout, disk and size caps, and in a stricter mode run builds in an isolated builder rather than the main engine.

### ADR-010: Env var secrets encrypted at rest with an application key
- Decision: authenticated encryption per value, with key supplied by environment, never stored in the database.
- Consequences: key rotation needs a re-encrypt job (documented, not built in v1).

### ADR-011: Idempotent webhooks
- Decision: store GitHub delivery ID with a unique constraint; a repeated delivery returns success without creating work. Also dedupe by (project, commit) within a short window.

### ADR-012: LLM access behind a provider interface, advisory only
- Decision: single "explain failure" function; provider selected by config. Inputs are redacted and truncated. Failures degrade silently to raw error.
- Consequences: swapping Groq, Gemini, or local Ollama needs no pipeline change. AI can never block or fail a deployment.

### ADR-013: Free hostnames via wildcard DNS service
- Decision: use a wildcard IP-based DNS service for demo URLs.
- Consequences: no domain cost; shared HTTPS rate limits, so demo uses HTTP or a free tunnel for TLS.

### ADR-014: Observability from day one
- Decision: structured logs with deployment ID, Prometheus metrics (queue depth, build duration histogram, outcome counters), Grafana dashboards committed as files.

## 3. Data Model (logical)

- **users:** id, github_id (unique), handle, role, disabled, created_at, updated_at
- **projects:** id, owner_id (FK users, RESTRICT), name, slug (unique, immutable), repo_url, branch, disabled, retention_count (default 5), created_at, updated_at
- **env_vars:** id, project_id (FK projects, CASCADE), key, encrypted_value, created_at, updated_at (`UNIQUE(project_id, key)`)
- **deployments:** id, project_id (FK projects, RESTRICT), commit_sha, branch, type (`deploy` | `rollback`), rollback_from_id (nullable self-FK, SET NULL), status (7-value CHECK), image_tag, container_id, failure_reason, ai_explanation, timestamps (queued_at, started_at, finished_at)
- **webhook_deliveries:** delivery_id (PK), project_id (nullable FK projects, SET NULL), received_at *(v1 uses global `GITHUB_WEBHOOK_SECRET` env var)*
- **log_archive:** deployment_id (PK + FK deployments, CASCADE), content, line_count, archived_at

Invariants:
- At most one deployment per project is `live`.
- A deployment's status history is monotonic per the state machine.
- Slug is immutable after creation (URL stability).

## 4. Key Algorithms (pseudo)

### Pipeline
```
on job(deployment):
  transition(queued -> building) or abort if it fails (already cancelled)
  start timeout timer
  clone shallow at the specified commit
  validate repo size and presence of build file
  build image with limits, streaming output
  transition(building -> deploying)
  start container (limits, labels, env, network)
  poll health until healthy or deadline
  if healthy:
      atomically: mark new live, mark previous live superseded
      stop old container after short drain delay
  else:
      stop and remove new container
      mark failed with reason
  always: cleanup workspace, flush logs, archive, record metrics
```

### Crash recovery
```
on worker start:
  find deployments stuck in building/deploying older than threshold
  for each: remove orphaned container, mark failed with reason "worker interrupted"
```

### Rollback
```
validate target is a prior successful deployment of this project and its image still exists
create new deployment row of type rollback pointing to that image
run the deploy half of the pipeline (skip clone/build)
```

### Cleanup
```
per project: keep last N images and the live one
global: prune dangling images, stopped containers, old workspaces
if disk usage above threshold: prune more aggressively and alert operator
```

## 5. Security Threat Model (summary)
| Threat | Control |
|--------|---------|
| Forged webhook | HMAC verification, constant-time compare |
| Replay | Delivery-ID uniqueness |
| Resource exhaustion by tenant | CPU/memory/PID limits, build timeout, concurrency caps |
| Lateral movement to platform services | Network segmentation, no socket mount |
| Secret leakage in logs or LLM prompts | Redaction pass before storing or sending |
| Subdomain takeover or slug abuse | Reserved slug list, immutable slugs |
| Abusive user | Disable flag, rate limits, allowlist |

## 6. Failure Modes
| Failure | Behavior |
|---------|----------|
| Redis down | API rejects new deploys with clear error; running apps unaffected |
| Postgres down | Same; proxy keeps routing existing containers |
| Worker crash | Recovery sweep on restart |
| LLM down | Raw error shown |
| Health check fails | Old version continues serving |
| Disk full | Cleanup triggers, builds paused until space is available |

## 7. Future Work
Nixpacks auto-detection, preview environments, gVisor, multi-node via k3s, custom domains, build cache sharing.
