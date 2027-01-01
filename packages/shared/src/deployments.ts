import type pg from "pg";
import type { DeploymentStatus } from "./constants.js";
import { canTransition, type TransitionDenialCode } from "./state-machine.js";

export interface DeploymentRow {
  id: string;
  project_id: string;
  commit_sha: string;
  branch: string;
  type: "deploy" | "rollback";
  rollback_from_id: string | null;
  status: DeploymentStatus;
  image_tag: string | null;
  container_id: string | null;
  failure_reason: string | null;
  ai_explanation: string | null;
  queued_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
}

export interface DeploymentTransitionEvent {
  deploymentId: string;
  projectId: string;
  from: DeploymentStatus;
  to: DeploymentStatus;
  occurredAt: string;
}

export type TransitionEventHook = (
  event: DeploymentTransitionEvent
) => void | Promise<void>;

// Placeholder hook called ONLY after a transition commits in Postgres.
// Later phases plug in structured logs, SSE updates, metrics, or AI failure explanations.
const defaultOnEvent: TransitionEventHook = () => { };

export type TransitionOutcome =
  | { ok: true; kind: "ok"; deployment: DeploymentRow }
  | {
    ok: false;
    kind: "illegal";
    code: TransitionDenialCode | "FAILURE_REASON_REQUIRED";
    message: string;
  }
  | { ok: false; kind: "not_found"; message: string }
  | {
    ok: false;
    kind: "lost_race";
    expectedStatus: DeploymentStatus;
    actualStatus: DeploymentStatus;
    message: string;
  };

export type PromoteToLiveOutcome =
  | {
    ok: true;
    kind: "ok";
    deployment: DeploymentRow;
    supersededDeployment: DeploymentRow | null;
  }
  | { ok: false; kind: "not_found"; message: string }
  | {
    ok: false;
    kind: "lost_race";
    expectedStatus: "deploying";
    actualStatus: DeploymentStatus;
    message: string;
  };

export interface ApplyTransitionInput {
  pool: pg.Pool;
  deploymentId: string;
  from: string;
  to: string;
  failureReason?: string;
  onEvent?: TransitionEventHook;
}

// Applies a single deployment state transition safely (ADR-007).
// Order: pure check -> required-reason check -> ONE conditional UPDATE -> classify result.
export async function applyTransition(
  input: ApplyTransitionInput
): Promise<TransitionOutcome> {
  const { pool, deploymentId, from, to, failureReason } = input;
  const onEvent = input.onEvent ?? defaultOnEvent;

  // 1. Pure rule check before touching Postgres.
  const check = canTransition(from, to);
  if (!check.allowed) {
    return {
      ok: false,
      kind: "illegal",
      code: check.code,
      message: check.message,
    };
  }

  // 2. Require a non-empty reason when moving to failed.
  const trimmedReason = failureReason?.trim();
  if (to === "failed" && !trimmedReason) {
    return {
      ok: false,
      kind: "illegal",
      code: "FAILURE_REASON_REQUIRED",
      message: 'A non-empty failureReason is required when moving to "failed"',
    };
  }

  // 3. Build ONE conditional UPDATE; timestamps are always assigned by Postgres now().
  const setClauses: string[] = ["status = $1"];
  const values: unknown[] = [to];

  if (to === "building" || (from === "queued" && to === "deploying")) {
    setClauses.push("started_at = COALESCE(started_at, now())");
  }

  if (to === "failed" || to === "cancelled" || to === "superseded" || to === "live") {
    setClauses.push("finished_at = now()");
  }

  if (to === "failed") {
    values.push(trimmedReason);
    setClauses.push(`failure_reason = $${values.length}`);
  }

  values.push(deploymentId);
  const idParam = values.length;
  values.push(from);
  const fromParam = values.length;

  const updateResult = await pool.query<DeploymentRow>(
    `UPDATE deployments
     SET ${setClauses.join(", ")}
     WHERE id = $${idParam} AND status = $${fromParam}
     RETURNING *`,
    values
  );

  // 4. Success: emit placeholder event after the DB write succeeded.
  if (updateResult.rowCount === 1) {
    const deployment = updateResult.rows[0];
    await onEvent({
      deploymentId: deployment.id,
      projectId: deployment.project_id,
      from: from as DeploymentStatus,
      to: to as DeploymentStatus,
      occurredAt: new Date().toISOString(),
    });
    return { ok: true, kind: "ok", deployment };
  }

  // 5. Zero rows updated: distinguish "does not exist" from "another actor moved it first".
  const existing = await pool.query<{ status: DeploymentStatus }>(
    "SELECT status FROM deployments WHERE id = $1",
    [deploymentId]
  );

  if (existing.rowCount === 0) {
    return {
      ok: false,
      kind: "not_found",
      message: `Deployment "${deploymentId}" not found`,
    };
  }

  const actualStatus = existing.rows[0].status;
  return {
    ok: false,
    kind: "lost_race",
    expectedStatus: from as DeploymentStatus,
    actualStatus,
    message: `Expected deployment "${deploymentId}" to be "${from}", but found "${actualStatus}"`,
  };
}

export interface PromoteToLiveInput {
  pool: pg.Pool;
  deploymentId: string;
  projectId: string;
  onEvent?: TransitionEventHook;
}

// Atomically supersedes the previous live deployment (if any) and promotes the target to live (ADR-008).
// Uses ONE Postgres transaction so the old live row is never lost if promotion fails.
export async function promoteToLive(
  input: PromoteToLiveInput
): Promise<PromoteToLiveOutcome> {
  const { pool, deploymentId, projectId } = input;
  const onEvent = input.onEvent ?? defaultOnEvent;

  const client = await pool.connect();
  let committed = false;

  try {
    await client.query("BEGIN");

    // Step 1: Demote the current live deployment FIRST so the partial unique index
    // (one live deployment per project) allows the target row to become live next.
    const supersedeResult = await client.query<DeploymentRow>(
      `UPDATE deployments
       SET status = 'superseded', finished_at = now()
       WHERE project_id = $1 AND status = 'live' AND id <> $2
       RETURNING *`,
      [projectId, deploymentId]
    );
    const supersededDeployment = supersedeResult.rows[0] ?? null;

    // Step 2: Conditionally promote the target ONLY if it is currently 'deploying'.
    const promoteResult = await client.query<DeploymentRow>(
      `UPDATE deployments
       SET status = 'live', finished_at = now()
       WHERE id = $1 AND project_id = $2 AND status = 'deploying'
       RETURNING *`,
      [deploymentId, projectId]
    );

    if (promoteResult.rowCount === 0) {
      // Undo the demotion so the previously live deployment stays live!
      await client.query("ROLLBACK");

      const existing = await client.query<{ status: DeploymentStatus }>(
        "SELECT status FROM deployments WHERE id = $1 AND project_id = $2",
        [deploymentId, projectId]
      );

      if (existing.rowCount === 0) {
        return {
          ok: false,
          kind: "not_found",
          message: `Deployment "${deploymentId}" not found for project "${projectId}"`,
        };
      }

      const actualStatus = existing.rows[0].status;
      return {
        ok: false,
        kind: "lost_race",
        expectedStatus: "deploying",
        actualStatus,
        message: `Expected deployment "${deploymentId}" to be "deploying", but found "${actualStatus}"`,
      };
    }

    await client.query("COMMIT");
    committed = true;

    const deployment = promoteResult.rows[0];

    // Emit events ONLY after COMMIT succeeds (never for a rolled-back transaction).
    if (supersededDeployment) {
      await onEvent({
        deploymentId: supersededDeployment.id,
        projectId,
        from: "live",
        to: "superseded",
        occurredAt: new Date().toISOString(),
      });
    }

    await onEvent({
      deploymentId: deployment.id,
      projectId,
      from: "deploying",
      to: "live",
      occurredAt: new Date().toISOString(),
    });

    return { ok: true, kind: "ok", deployment, supersededDeployment };
  } catch (err) {
    if (!committed) {
      await client.query("ROLLBACK");
    }
    throw err;
  } finally {
    client.release();
  }
}
