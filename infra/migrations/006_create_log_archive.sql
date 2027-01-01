-- migrate:up
CREATE TABLE log_archive (
  deployment_id uuid PRIMARY KEY,
  content text NOT NULL,
  line_count integer NOT NULL,
  archived_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT log_archive_deployment_id_fk FOREIGN KEY (deployment_id) REFERENCES deployments (id) ON DELETE CASCADE,
  CONSTRAINT log_archive_line_count_check CHECK (line_count >= 0)
);

-- migrate:down
DROP TABLE IF EXISTS log_archive;
