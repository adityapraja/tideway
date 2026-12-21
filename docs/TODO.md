# Tideway — Later / Backlog (v2+)

Ideas and alternatives intentionally deferred from v1 to keep the core platform simple and shippable.

## Port & Health Check
- [ ] **Configurable port & health-check path per project:** Allow projects to specify a custom internal port (e.g., `8080`, `5000`) and health-check endpoint (e.g., `/healthz`) instead of requiring `PORT=3000` and `GET /`. Requires a schema migration, UI fields, and validation.

## Build System
- [ ] **Auto-generated Dockerfile / Nixpacks support:** Auto-detect plain Node.js repos (or use Nixpacks) so users do not need to supply a root `Dockerfile`.

## Routing & Domains
- [ ] **Custom domains & automated TLS:** Support user-owned domains with Let's Encrypt certificates instead of wildcard DNS (`nip.io`).

## Security & Isolation
- [ ] **Stronger kernel isolation (gVisor / Firecracker):** Run user containers with a sandboxed user-space kernel or microVM to close the shared-host-kernel gap noted in ADR-009.
- [ ] **Isolated build environment:** Run `docker build` inside a dedicated builder (e.g., DinD or rootless BuildKit) rather than the main Docker engine.
