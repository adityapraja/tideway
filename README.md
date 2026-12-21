# Tideway

A self-hosted mini deployment platform: GitHub push → build → isolated container → live URL, with live logs, zero-downtime deploys, rollback, and optional AI explanations of failed builds.

> **Status:** Work in progress — Phase 0 (scaffolding, contracts, local stack, CI) complete.

## Prerequisites

- **Linux** (or WSL2 on Windows / Docker Desktop on macOS)
- **Node.js** (v24+ recommended; matches CI)
- **pnpm** (`packageManager`: `pnpm@12.30.1`)
- **Docker** with **Docker Compose v2** (`docker compose`)

## Quick Start

1. **Clone and install dependencies:**
   ```bash
   git clone <your-repo-url>
   cd tideway
   pnpm install --frozen-lockfile
   ```

2. **Create your local `.env`:**
   ```bash
   cp .env.example .env
   ```
   Edit `.env` if you need to change ports or local credentials. Never commit `.env`.

3. **Start the local infrastructure stack (Postgres, Redis, Traefik):**
   ```bash
   docker compose --env-file .env -f infra/docker-compose.yml up -d
   docker compose -f infra/docker-compose.yml ps
   ```
   Wait until `postgres` and `redis` show `(healthy)` and `traefik` shows `Up`.

4. **Run all checks (lint, typecheck, build, tests):**
   ```bash
   pnpm check
   ```

5. **Run the skeleton apps locally:**
   ```bash
   # API (http://localhost:4000/health)
   node --env-file=.env apps/api/dist/index.js

   # Worker (Ctrl+C for graceful shutdown)
   pnpm --filter @tideway/worker start

   # Dashboard (Next.js dev server)
   pnpm --filter dashboard dev
   ```

## Stop the Stack

```bash
docker compose -f infra/docker-compose.yml down
```
*(Your Postgres data is preserved in the named volume `postgres_data`. Add `-v` only if you intentionally want to wipe the database.)*

## Repository Layout

```text
apps/dashboard   Next.js UI
apps/api         Express API (thin — never builds images)
apps/worker      Build and deploy pipeline
packages/shared  Shared constants, types, and structured JSON logger
infra/           Docker Compose stack (Postgres, Redis, Traefik)
docs/            PRD, ARD, DESIGN, TODO
.github/         CI workflow
```

## Documentation

- [docs/PRD.md](docs/PRD.md) — product requirements and goals
- [docs/ARD.md](docs/ARD.md) — architecture and ADRs (decision records)
- [docs/DESIGN.md](docs/DESIGN.md) — concrete contracts (ports, builds, slugs, state machine, isolation, routing labels)
- [docs/TODO.md](docs/TODO.md) — deferred v2+ backlog
- [SECURITY.md](SECURITY.md) — security notes and reporting
- [AGENT.md](AGENT.md) — conventions and hard rules for coding assistants

## Phase Checklist

- [x] **Phase 0:** Contract, monorepo layout, skeleton apps, `.env.example`, Compose stack, Traefik routing experiment, guardrails, CI
- [ ] **Phase 1:** Data model, migrations, and shared state machine
- [ ] **Phase 2:** API, GitHub OAuth, project CRUD, and webhook receiver
- [ ] **Phase 3:** Worker build/deploy pipeline and crash recovery
- [ ] **Phase 4:** Traefik routing, zero-downtime swaps, and rollback
- [ ] **Phase 5:** Live SSE log streaming and dashboard UI
- [ ] **Phase 6:** Container security hardening and attack suite
- [ ] **Phase 7:** AI build-failure explainer (advisory only)
- [ ] **Phase 8:** Observability (Prometheus/Grafana) and cleanup scheduler
- [ ] **Phase 9:** Deploy the platform itself, load test, and demo
