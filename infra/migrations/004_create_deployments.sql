-- migrate:up
CREATE TABLE deployments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  commit_sha text NOT NULL,
  branch text NOT NULL,
  type text NOT NULL DEFAULT 'deploy',
  rollback_from_id uuid,
  status text NOT NULL DEFAULT 'queued',
  image_tag text,
  container_id text,
  failure_reason text,
  ai_explanation text,
  queued_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,

  CONSTRAINT deployments_project_id_fk FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE RESTRICT,
  CONSTRAINT deployments_rollback_from_id_fk FOREIGN KEY (rollback_from_id) REFERENCES deployments (id) ON DELETE SET NULL,
  CONSTRAINT deployments_type_check CHECK (type IN ('deploy', 'rollback')),
  CONSTRAINT deployments_status_check CHECK (
    status IN ('queued', 'building', 'deploying', 'live', 'failed', 'cancelled', 'superseded')
  )
);

-- Partial unique index: at most ONE live deployment per project at any time (ADR-008).
CREATE UNIQUE INDEX idx_deployments_one_live_per_project
  ON deployments (project_id)
  WHERE status = 'live';

-- Fast project deployment history list (newest first).
CREATE INDEX idx_deployments_project_queued
  ON deployments (project_id, queued_at DESC);

-- Fast worker crash-recovery sweep for stuck building/deploying rows.
CREATE INDEX idx_deployments_status_started
  ON deployments (status, started_at);

-- Fast (project, commit) short-window dedupe check (ADR-011).
CREATE INDEX idx_deployments_project_commit_queued
  ON deployments (project_id, commit_sha, queued_at DESC);

-- migrate:down
DROP TABLE IF EXISTS deployments;
