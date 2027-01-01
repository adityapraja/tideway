-- migrate:up
CREATE TABLE webhook_deliveries (
  delivery_id text PRIMARY KEY,
  project_id uuid,
  received_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT webhook_deliveries_project_id_fk FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE SET NULL
);

-- migrate:down
DROP TABLE IF EXISTS webhook_deliveries;
