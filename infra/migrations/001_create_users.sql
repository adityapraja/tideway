-- migrate:up
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  github_id bigint NOT NULL,
  handle text NOT NULL,
  role text NOT NULL DEFAULT 'developer',
  disabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT users_github_id_unique UNIQUE (github_id),
  CONSTRAINT users_role_check CHECK (role IN ('developer', 'operator'))
);

-- migrate:down
DROP TABLE IF EXISTS users;
