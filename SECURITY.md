# Security

Tideway builds and runs code written by other people. That makes security a core feature, not an afterthought. This file states the policy, the baseline every user container must meet, and how to report problems.

## Status and honesty
Tideway is a learning and portfolio project. It is **not** hardened for hostile public use. Containers share the host kernel, so a determined attacker could potentially escape. The public demo is protected by an allowlist of users for this reason. Stronger options (gVisor, rootless Docker, microVMs) are listed as future work in `docs/ARD.md`.

## Trust zones
- **Trusted:** dashboard, API, worker, Postgres, Redis.
- **Semi-trusted:** GitHub, verified by webhook signature.
- **Untrusted:** everything inside user repositories and user containers.

## Isolation baseline (every user container)
- Memory, CPU, and process-count limits
- Runs as a non-root user
- All Linux capabilities dropped unless proven necessary
- No privileged mode, no host mounts
- Root filesystem read-only where the app allows
- **Never** receives the Docker socket
- Lives on the apps network only, with no route to Postgres or Redis
- Build and run timeouts, plus repo and image size caps

## Secrets policy
- Real secrets live only in untracked `.env` files or the host's secret store.
- `.env.example` contains fake values only.
- Project environment variables are encrypted at rest and never shown again in plain text.
- All logs and all text sent to an LLM pass through redaction first.
- If a secret is ever committed, treat it as leaked: rotate it immediately, then clean up history.
- Never paste real secrets into AI chats.

## Webhook policy
- Verify the signature on the raw request body with a constant-time comparison before anything else.
- Reject missing or invalid signatures.
- Deduplicate by delivery ID.

## Access policy
- GitHub login only.
- Demo mode allows only allowlisted GitHub handles.
- Operators can disable users and projects.
- Reserved slugs cannot be claimed.

## AI usage policy
- The LLM feature is advisory only and can never block a deployment.
- Only a truncated, redacted log tail is sent.
- Output is labeled as AI-generated and possibly wrong.

## Known gaps (update as you learn)
- Shared kernel between containers
- No automatic key rotation for env-var encryption
- Builds run on the same engine as the platform unless a stricter builder mode is added

## Verification
The attack suite (fork bomb, memory hog, internal network scan, log spam, infinite build) lives in the repo and its results are documented in the README. Re-run it after any change to container options or networking.

## Reporting a vulnerability
Open a private security advisory on the GitHub repository, or email the maintainer at adityapraja07@gmail.com . Please do not open a public issue for security problems. Expect an acknowledgement within a few days.
