# DESIGN.md — Tideway Contract

Status: Draft v1 (in progress)

This document locks in the concrete contracts shared by `apps/dashboard`, `apps/api`, `apps/worker`, `packages/shared`, and `infra/`. Changing a contract here requires updating affected apps and checking `docs/ARD.md` for ADR conflicts.

---

## 1. Port Contract & Health Check

- **Container port:** Every user app must listen on **`PORT=3000`**, injected as an environment variable at runtime.
- **Bind interface:** Apps must bind to **`0.0.0.0`** (all network interfaces), never `127.0.0.1` / `localhost`.
- **No host port publishing:** User containers never use `-p host:container`. Traefik reaches them directly over the isolated Docker runtime network on container port `3000`, so multiple apps can use port `3000` simultaneously with no conflicts.
- **Health check:**
  - Method & path: `GET /` on container port `3000` over the internal runtime network.
  - Polling interval: every **2 seconds**.
  - **Healthy:** Any HTTP response with status code **`< 500`** (`200`, `301`, `404`, etc. prove the server is running and answering HTTP).
  - **Deadline:** **60 seconds** from container start. If not healthy by then, the deployment transitions to `failed`, the new container is stopped and removed, and any previously live container keeps serving traffic.

---

## 2. Build Contract

- **Required file:** A `Dockerfile` at the repository root (`./Dockerfile`). Missing it fails the deployment early with a clear message.
- **Clone strategy:** Shallow clone (`--depth 1`) of the target commit/branch with a **60-second** timeout.
- **Repo size cap:** Reject cloned repos larger than **200 MB** (excluding `.git`).
- **Build timeout:** **5 minutes (300 seconds)** wall-clock limit per build. Exceeding it aborts the build and marks the deployment `failed`.
- **Image size cap:** Reject images exceeding **1 GB**.
- **Secrets rule:** Platform secrets are never passed to `docker build`. User env vars are injected at **container runtime**, never baked into image layers.
- **Target architecture:** Build for the host VM's native CPU architecture (no cross-platform emulation in v1).

---

## 3. URL Scheme

- **URL pattern:**
  - Local dev: `http://<slug>.127.0.0.1.nip.io` (fallback when offline: `http://<slug>.localhost`).
  - Demo VM: `http://<slug>.<VM_PUBLIC_IP>.nip.io` (wildcard DNS per ADR-013; HTTP or free tunnel for TLS).
- **Slug rules:**
  - Lowercase ASCII letters (`a-z`), digits (`0-9`), and hyphens (`-`) only.
  - Length: **3 to 40 characters**.
  - Must not start or end with `-`, and must not contain consecutive hyphens (`--`).
  - Enforced with a **database `UNIQUE` constraint**, not only in application code.
- **Reserved slugs (blocked):**
  - `api`, `app`, `dashboard`, `admin`, `www`, `traefik`, `proxy`, `docs`, `status`, `metrics`, `grafana`, `prometheus`, `redis`, `postgres`, `db`, `mail`, `auth`, `login`, `static`, `assets`, `cdn`, `webhook`, `webhooks`, `health`, `internal`, `system`, `tideway`.
- **Immutability:** Slugs cannot change after creation (guarantees URL stability, prevents subdomain takeover, and keeps labels/tags consistent). Display `name` may be renamed anytime.

---

## 4. Deployment State Machine

All status changes go exclusively through the shared `transition(id, from, to)` function using a conditional DB update (`WHERE id = $1 AND status = $from`). If `0` rows are updated, the caller lost the race and must abort.

| Current (`from`) | Allowed next (`to`) | Meaning |
|---|---|---|
| `queued` | `building`, `deploying`, `cancelled`, `failed` | Normal build, rollback (skips build), user cancel, or queue/recovery failure. |
| `building` | `deploying`, `failed`, `cancelled` | Build succeeded, clone/build/timeout failed, or user cancelled. |
| `deploying` | `live`, `failed` | Health check passed, or container failed / timed out. |
| `live` | `superseded` | Newer deployment (or rollback) passed health checks and took over traffic. |
| `failed` | *(none — terminal)* | Permanent end state. |
| `cancelled` | *(none — terminal)* | Permanent end state. |
| `superseded` | *(none — terminal)* | Permanent end state. |

- **Single-live invariant:** At most one deployment per project is `live` at any time. Swapping `old: live -> superseded` and `new: deploying -> live` happens atomically in one transaction.
- **Forward-only:** Preserves immutable history and prevents races between worker, cancel, and rollback actions.
- **Rollback rule:** Rollback always creates a **new** deployment row (`type: rollback`) reusing the target deployment's stored `image_tag`, skipping clone/build (`queued -> deploying -> live`). It never revives a `superseded` row.
