# AGENT.md

Instructions for AI coding assistants (Claude Code, Cursor, Copilot, etc.) working in this repository. Read this file and `docs/PRD.md`, `docs/ARD.md`, `docs/IMPLEMENTATION.md` before making changes.

## Project in one paragraph
Tideway is a self-hosted mini deployment platform: GitHub push to build to container to live URL, with live logs, rollback, and an optional AI explanation of failed builds. Stack: Next.js dashboard, Express API, Node worker, Postgres, Redis + BullMQ, Docker engine, Traefik.

## Working agreement
- **I am learning.** Explain your reasoning briefly. Do not silently rewrite large areas.
- **Work one phase at a time** as defined in `IMPLEMENTATION.md`. State which phase and task you are on.
- **Ask before** adding a dependency, changing the data model, or deviating from an ADR. If a change contradicts an ADR, propose a new ADR rather than just doing it.
- **Small diffs.** Prefer a focused change plus tests over a sweeping refactor.
- If requirements are ambiguous, ask one concise question rather than guessing.

## Learning mode (always on)
The person building this is learning. For every change:
- Before acting, say what you are about to do and why.
- After acting, explain what it does, why this approach over the main alternative, what would break without it, and one common beginner mistake.
- Define jargon the first time you use it.
- Flag anything you are unsure about and name the official doc to verify against. Never guess version numbers or config keys.
- Do not skip ahead to the next step without confirmation.
- Never ask for, accept, or echo real secrets.
- See `docs/AI_WORKFLOW.md` and `docs/PHASE0_PROMPTS.md`.

## Repo layout
```
apps/dashboard   Next.js UI
apps/api         Express API (no build logic here)
apps/worker      Build and deploy pipeline
packages/shared  Types, constants, state machine, redaction, validation
infra/           Compose files, proxy config, dashboards, provisioning
docs/            PRD, ARD, IMPLEMENTATION, DESIGN
```
Boundary rule: apps may import from `packages/shared`, never from each other.

## Hard rules (never violate)
1. **State machine:** deployment status changes only through the shared transition function. Never write a status directly.
2. **Untrusted code:** user containers never get the Docker socket, host mounts, platform network access, or privileged mode. Every user container gets CPU, memory, and PID limits, a non-root user, dropped capabilities.
3. **Secrets:** never log, print, commit, or send to the LLM any secret or env var value. All log output and LLM input passes through the redaction function first.
4. **Webhooks:** verify the signature on the raw body using constant-time comparison before any parsing or side effect. Enforce delivery-ID idempotency.
5. **AI is advisory:** AI failure, slowness, or absence must never fail or block a deployment.
6. **API stays thin:** the API enqueues work; only the worker builds and runs containers.
7. **Idempotency and cleanup:** every pipeline step must be safe to retry, and the cleanup step must run in a finally-style path.
8. **No schema changes** without a migration file.

## Conventions
- Language: TypeScript everywhere, strict mode.
- Validate all external input (HTTP bodies, webhook payloads, env vars) at the boundary with a schema.
- Errors: typed error classes with a machine-readable code and a human message; never swallow errors.
- Logging: structured JSON, always include `deploymentId` and `projectId` when known.
- Config: read from environment in one module; fail fast on missing variables.
- Naming: slugs are lowercase DNS-safe; statuses use the exact names in the state machine.
- Time limits: every network call and subprocess has an explicit timeout.
- Comments explain why, not what.

## Testing expectations
- New logic ships with tests. Pure functions (state machine, slug rules, redaction, signature check, sequence dedupe) need thorough unit tests including edge cases.
- Integration tests use real Postgres and Redis via containers, not mocks, for queue and database behavior.
- Anything touching isolation needs a negative test proving the restriction holds.
- Do not mark a task done if tests are failing or skipped.

## Commands (fill in as the repo develops)
```
start stack:        docker compose --env-file .env -f infra/docker-compose.yml up -d
stop stack:         docker compose -f infra/docker-compose.yml down
install:            pnpm install --frozen-lockfile
build:              pnpm build
build shared:       pnpm build:shared
typecheck:          pnpm typecheck
run unit tests:     pnpm test
integration tests:  TEST_DATABASE_URL="postgresql://tideway:change_me_local_only@localhost:5432/tideway_test" pnpm test:integration
lint:               pnpm lint
format check:       pnpm format:check
full check:         pnpm check
migrate:            pnpm migrate:up   (also: pnpm migrate:down, pnpm migrate:status)
seed dev DB:        pnpm seed   (local dev DB only; refuses prod/test)
```

## Definition of done
Tests pass, lint clean, no secrets in diffs, docs updated if behavior changed, ADR added if a decision changed, and a short summary of what changed and why.

## Review checklist for each change
- Does it respect every hard rule above?
- What happens if this step crashes halfway? Is state recoverable?
- What happens on a duplicate or out-of-order event?
- Can a malicious repo abuse this path?
- Are timeouts, limits, and cleanup in place?
- Are logs useful and free of secrets?

## Things the agent should proactively flag
Race conditions, missing timeouts, unbounded memory or log growth, disk growth, missing indexes, and any place where user input reaches a shell, file path, or container option unvalidated.

## Out of scope for v1
Kubernetes, custom domains, billing, teams, serverless functions. Do not build these unless asked.
