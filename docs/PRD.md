# PRD: Mini Vercel (working name: "Tideway")

Status: Draft v1 | Owner: you | Audience: you, reviewers, AI coding agents

## 1. Summary
A self-hosted deployment platform. A user connects a GitHub repository. On every push, the platform builds the repo into a container image, runs it in an isolated container, and exposes it at a unique URL. Users see live build logs, can roll back, and get a plain-English explanation when a build fails.

## 2. Goals
- G1: Git push to live URL with no manual steps.
- G2: Safe execution of untrusted user code (resource limits, isolation).
- G3: Zero-downtime deploys and one-click rollback.
- G4: Real-time build logs in the dashboard.
- G5: AI explanation of failed builds (small, optional, never blocks a deploy).
- G6: Runs and demos at zero cost.
- G7: Resume-grade engineering: tests, CI, observability, documented trade-offs.

## 3. Non-Goals (v1)
- Custom domains, paid billing, teams/orgs.
- Serverless functions or edge runtime.
- Multi-node scheduling or Kubernetes.
- Non-Docker build systems (Nixpacks is a stretch goal).
- Databases-as-a-service for user apps.

## 4. Personas
- **Developer (primary):** has a repo, wants it live fast, wants clear errors.
- **Platform operator (you):** wants to see system health, abuse, and disk usage.
- **Recruiter/interviewer:** opens the demo link and README for 2 minutes.

## 5. User Stories and Acceptance Criteria

### Auth and projects
- US1: As a developer, I sign in with GitHub so I do not manage passwords.
  - AC: only allowlisted GitHub users can create projects in demo mode.
- US2: I create a project from a repo URL and branch.
  - AC: slug is unique, lowercase, DNS-safe; invalid repo URL is rejected with a clear message.
- US3: I set environment variables.
  - AC: values are encrypted at rest and never shown again in plain text after saving.

### Deploying
- US4: A push to the tracked branch triggers a deployment.
  - AC: webhook with a bad signature is rejected; duplicate deliveries do not create duplicate deployments.
- US5: I can trigger a deploy manually.
- US6: I see live logs while building.
  - AC: late viewers see full history, then live lines, without gaps or duplicates.
- US7: My app is reachable at its URL once healthy.
  - AC: old version keeps serving until the new one passes health checks.
- US8: I can roll back to a previous successful deployment.
  - AC: rollback does not rebuild; it reuses the stored image.
- US9: When a build fails, I see a short AI explanation and suggested fix.
  - AC: appears within about 10 seconds; if the AI is unavailable, the raw error still shows.

### Operations
- US10: As operator, I see builds per hour, failure rate, build duration, and disk usage.
- US11: As operator, I can disable a project or user to stop abuse.

## 6. Functional Requirements
| ID | Requirement | Priority |
|----|-------------|----------|
| F1 | GitHub OAuth login | Must |
| F2 | Project CRUD | Must |
| F3 | Webhook receiver with signature verification and idempotency | Must |
| F4 | Async build queue with retries disabled for builds, enabled for infra errors | Must |
| F5 | Build pipeline: clone, build image, run, health check, switch traffic | Must |
| F6 | Dynamic routing by hostname | Must |
| F7 | Log capture, replay, and live stream | Must |
| F8 | Deployment state machine with enforced transitions | Must |
| F9 | Rollback | Must |
| F10 | Resource limits and isolation per container | Must |
| F11 | Env var management (encrypted) | Should |
| F12 | AI failure explanation with secret redaction | Should |
| F13 | Preview deployments per branch | Could |
| F14 | Metrics and dashboards | Should |
| F15 | Cleanup job for old images and containers | Must |
| F16 | Auto-generated Dockerfile for plain Node repos | Could |

## 7. Non-Functional Requirements
- **Performance:** webhook responds in under 500 ms (enqueue only). A small Node app builds and goes live in under 3 minutes on the demo VM.
- **Reliability:** worker crash mid-build must leave the deployment in a recoverable state (marked failed or re-queued), never stuck in "building" forever.
- **Security:** untrusted code never gets the Docker socket, platform DB, or Redis. Secrets are never logged.
- **Cost:** zero. Free tiers only; every external dependency must have a documented fallback.
- **Observability:** structured logs with a deployment ID on every line; metrics for queue depth and build outcomes.
- **Portability:** whole stack starts with one compose command locally.

## 8. Constraints
- Single free VM (assume 1 to 4 vCPU, 6 to 24 GB RAM depending on provider; ARM possible, so images must be multi-arch aware).
- Limited disk; storage pruning is mandatory.
- Free LLM tiers have rate limits and may change.

## 9. Success Metrics
- Demo: push-to-live under 3 minutes for a hello-world app.
- Zero failed requests during a zero-downtime deploy under a simple load test.
- 100 percent of tested malicious-build scenarios contained (fork bomb, memory hog, network scan of internal services).
- README includes architecture diagram, trade-offs, and load-test numbers.

## 10. Risks
| Risk | Mitigation |
|------|-----------|
| Untrusted code escapes or abuses host | Limits, non-root, dropped capabilities, isolated network, allowlisted users |
| Disk fills | Scheduled pruning, per-project image retention (keep last N) |
| Free LLM disappears or rate-limits | Provider abstraction plus graceful fallback to raw error |
| Free VM unavailable | Fully local compose path is the primary demo fallback; record a video |
| Webhook replay or forgery | Signature check plus delivery-ID dedupe |

## 11. Milestones
1. Contract and local stack (week 1)
2. Build and run pipeline (week 2)
3. Logs, dashboard, hardening (week 3)
4. AI, polish, observability, docs (week 4)

## 12. Open Questions
- Allow only Dockerfile repos in v1, or ship the Dockerfile generator?
- Retention: how many images per project (suggest 5)?
- Is HTTPS required for the demo, or is plain HTTP plus a tunnel acceptable?
