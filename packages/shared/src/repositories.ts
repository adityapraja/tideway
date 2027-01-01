import type pg from "pg";
import type { DeploymentRow } from "./deployments.js";
import {
  validateRepoUrl,
  validateSlug,
  type RepoUrlErrorCode,
  type SlugErrorCode,
} from "./validation.js";

export interface ProjectRow {
  id: string;
  owner_id: string;
  name: string;
  slug: string;
  repo_url: string;
  branch: string;
  disabled: boolean;
  retention_count: number;
  created_at: Date;
  updated_at: Date;
}

export interface CreateProjectInput {
  pool: pg.Pool;
  ownerId: string;
  name: string;
  slug: string;
  repoUrl: string;
  branch?: string;
  retentionCount?: number;
}

export type CreateProjectOutcome =
  | { ok: true; kind: "ok"; project: ProjectRow }
  | {
      ok: false;
      kind: "invalid_slug";
      code: SlugErrorCode;
      message: string;
    }
  | {
      ok: false;
      kind: "invalid_repo_url";
      code: RepoUrlErrorCode;
      message: string;
    }
  | {
      ok: false;
      kind: "slug_taken";
      slug: string;
      message: string;
    };

function isPgUniqueViolation(
  err: unknown,
  constraintName?: string
): boolean {
  if (!err || typeof err !== "object") return false;
  const pgErr = err as { code?: string; constraint?: string };
  if (pgErr.code !== "23505") return false;
  if (constraintName && pgErr.constraint !== constraintName) return false;
  return true;
}

// Validates slug and repoUrl, then inserts into Postgres.
// The database UNIQUE constraint on projects(slug) is the final authority on uniqueness.
export async function createProject(
  input: CreateProjectInput
): Promise<CreateProjectOutcome> {
  const slugCheck = validateSlug(input.slug);
  if (!slugCheck.valid) {
    return {
      ok: false,
      kind: "invalid_slug",
      code: slugCheck.code,
      message: slugCheck.message,
    };
  }

  const repoCheck = validateRepoUrl(input.repoUrl);
  if (!repoCheck.valid) {
    return {
      ok: false,
      kind: "invalid_repo_url",
      code: repoCheck.code,
      message: repoCheck.message,
    };
  }

  const branch = input.branch ?? "main";
  const retentionCount = input.retentionCount ?? 5;

  try {
    const res = await input.pool.query<ProjectRow>(
      `INSERT INTO projects (owner_id, name, slug, repo_url, branch, retention_count)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [input.ownerId, input.name, slugCheck.slug, repoCheck.repoUrl, branch, retentionCount]
    );
    return { ok: true, kind: "ok", project: res.rows[0] };
  } catch (err) {
    if (isPgUniqueViolation(err, "projects_slug_unique")) {
      return {
        ok: false,
        kind: "slug_taken",
        slug: slugCheck.slug,
        message: `Slug "${slugCheck.slug}" is already taken`,
      };
    }
    throw err;
  }
}

export async function getProjectById(
  pool: pg.Pool,
  projectId: string
): Promise<ProjectRow | null> {
  const res = await pool.query<ProjectRow>(
    "SELECT * FROM projects WHERE id = $1",
    [projectId]
  );
  return res.rows[0] ?? null;
}

export async function getProjectBySlug(
  pool: pg.Pool,
  slug: string
): Promise<ProjectRow | null> {
  const res = await pool.query<ProjectRow>(
    "SELECT * FROM projects WHERE slug = $1",
    [slug]
  );
  return res.rows[0] ?? null;
}

export type DisableProjectOutcome =
  | { ok: true; kind: "ok"; project: ProjectRow }
  | { ok: false; kind: "not_found"; message: string };

export async function disableProject(
  pool: pg.Pool,
  projectId: string
): Promise<DisableProjectOutcome> {
  const res = await pool.query<ProjectRow>(
    `UPDATE projects
     SET disabled = true, updated_at = now()
     WHERE id = $1
     RETURNING *`,
    [projectId]
  );

  if (res.rowCount === 0) {
    return {
      ok: false,
      kind: "not_found",
      message: `Project "${projectId}" not found`,
    };
  }

  return { ok: true, kind: "ok", project: res.rows[0] };
}

export interface CreateQueuedDeploymentInput {
  pool: pg.Pool;
  projectId: string;
  commitSha: string;
  branch: string;
}

export async function createQueuedDeployment(
  input: CreateQueuedDeploymentInput
): Promise<DeploymentRow> {
  const res = await input.pool.query<DeploymentRow>(
    `INSERT INTO deployments (project_id, commit_sha, branch, type, status)
     VALUES ($1, $2, $3, 'deploy', 'queued')
     RETURNING *`,
    [input.projectId, input.commitSha, input.branch]
  );
  return res.rows[0];
}

export async function listDeploymentsForProject(
  pool: pg.Pool,
  projectId: string,
  limit = 50
): Promise<DeploymentRow[]> {
  const res = await pool.query<DeploymentRow>(
    `SELECT * FROM deployments
     WHERE project_id = $1
     ORDER BY queued_at DESC, id DESC
     LIMIT $2`,
    [projectId, limit]
  );
  return res.rows;
}

export interface RecordWebhookDeliveryInput {
  pool: pg.Pool;
  deliveryId: string;
  projectId?: string;
}

export type RecordWebhookDeliveryOutcome =
  | { recorded: true; kind: "recorded"; deliveryId: string }
  | { recorded: false; kind: "already_seen"; deliveryId: string };

// Idempotent insert: duplicate GitHub delivery IDs return already_seen without throwing (ADR-011).
export async function recordWebhookDelivery(
  input: RecordWebhookDeliveryInput
): Promise<RecordWebhookDeliveryOutcome> {
  const res = await input.pool.query<{ delivery_id: string }>(
    `INSERT INTO webhook_deliveries (delivery_id, project_id)
     VALUES ($1, $2)
     ON CONFLICT (delivery_id) DO NOTHING
     RETURNING delivery_id`,
    [input.deliveryId, input.projectId ?? null]
  );

  if (res.rowCount === 0) {
    return {
      recorded: false,
      kind: "already_seen",
      deliveryId: input.deliveryId,
    };
  }

  return {
    recorded: true,
    kind: "recorded",
    deliveryId: res.rows[0].delivery_id,
  };
}
