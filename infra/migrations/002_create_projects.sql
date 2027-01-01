-- migrate:up
CREATE TABLE projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  name text NOT NULL,
  slug text NOT NULL,
  repo_url text NOT NULL,
  branch text NOT NULL DEFAULT 'main',
  disabled boolean NOT NULL DEFAULT false,
  retention_count integer NOT NULL DEFAULT 5,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT projects_owner_id_fk FOREIGN KEY (owner_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT projects_slug_unique UNIQUE (slug),
  CONSTRAINT projects_slug_format_check CHECK (
    slug ~ '^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$'
    AND slug NOT LIKE '%--%'
  ),
  CONSTRAINT projects_retention_count_check CHECK (retention_count >= 1)
);

CREATE INDEX idx_projects_owner_id ON projects (owner_id);

-- migrate:down
DROP TABLE IF EXISTS projects;
