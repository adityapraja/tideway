import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {
  createProject,
  createQueuedDeployment,
  disableProject,
  getProjectById,
  getProjectBySlug,
  listDeploymentsForProject,
  recordWebhookDelivery,
} from "./repositories.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error(
    "TEST_DATABASE_URL is required for integration tests (must point to a dedicated test database like tideway_test)."
  );
}

const parsedUrl = new URL(testDatabaseUrl);
const dbName = parsedUrl.pathname.replace(/^\//, "");
if (!dbName.toLowerCase().includes("test")) {
  throw new Error(
    `Refusing to run integration tests against database "${dbName}": database name must contain "test".`
  );
}

let pool: pg.Pool;

async function resetDatabase(): Promise<void> {
  await pool.query(
    "TRUNCATE TABLE log_archive, webhook_deliveries, deployments, env_vars, projects, users RESTART IDENTITY CASCADE"
  );
}

async function seedUser(): Promise<string> {
  const res = await pool.query<{ id: string }>(
    `INSERT INTO users (github_id, handle) VALUES ($1, $2) RETURNING id`,
    [2001, "repo-tester"]
  );
  return res.rows[0].id;
}

describe("repositories integration (real Postgres)", () => {
  before(() => {
    pool = new pg.Pool({ connectionString: testDatabaseUrl, max: 10 });
  });

  after(async () => {
    await pool.end();
  });

  beforeEach(async () => {
    await resetDatabase();
  });

  it("creates, fetches by id and slug, and disables a project", async () => {
    const ownerId = await seedUser();

    const created = await createProject({
      pool,
      ownerId,
      name: "My Blog",
      slug: "my-blog",
      repoUrl: "https://github.com/octocat/my-blog.git",
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    assert.equal(created.project.slug, "my-blog");
    assert.equal(created.project.repo_url, "https://github.com/octocat/my-blog");
    assert.equal(created.project.disabled, false);

    const byId = await getProjectById(pool, created.project.id);
    assert.equal(byId?.slug, "my-blog");

    const bySlug = await getProjectBySlug(pool, "my-blog");
    assert.equal(bySlug?.id, created.project.id);

    assert.equal(await getProjectBySlug(pool, "missing-app"), null);

    const disabled = await disableProject(pool, created.project.id);
    assert.equal(disabled.ok, true);
    if (disabled.ok) assert.equal(disabled.project.disabled, true);

    const missingDisable = await disableProject(
      pool,
      "00000000-0000-0000-0000-000000000000"
    );
    assert.equal(missingDisable.ok, false);
    if (!missingDisable.ok) assert.equal(missingDisable.kind, "not_found");
  });

  it("rejects reserved slugs and invalid repo URLs before inserting", async () => {
    const ownerId = await seedUser();

    const reserved = await createProject({
      pool,
      ownerId,
      name: "Reserved",
      slug: "api",
      repoUrl: "https://github.com/octocat/demo",
    });
    assert.equal(reserved.ok, false);
    if (!reserved.ok) {
      assert.equal(reserved.kind, "invalid_slug");
      assert.equal(reserved.code, "RESERVED_SLUG");
    }

    const badUrl = await createProject({
      pool,
      ownerId,
      name: "Bad URL",
      slug: "good-slug",
      repoUrl: "file:///etc/passwd",
    });
    assert.equal(badUrl.ok, false);
    if (!badUrl.ok) {
      assert.equal(badUrl.kind, "invalid_repo_url");
      assert.equal(badUrl.code, "UNSUPPORTED_PROTOCOL");
    }
  });

  it("returns slug_taken for sequential and simultaneous duplicate slugs", async () => {
    const ownerId = await seedUser();

    // Simultaneous race: two callers try to claim the exact same slug at once.
    const [r1, r2] = await Promise.all([
      createProject({
        pool,
        ownerId,
        name: "App One",
        slug: "race-app",
        repoUrl: "https://github.com/octocat/app-one",
      }),
      createProject({
        pool,
        ownerId,
        name: "App Two",
        slug: "race-app",
        repoUrl: "https://github.com/octocat/app-two",
      }),
    ]);

    const outcomes = [r1, r2];
    const winners = outcomes.filter((o) => o.ok);
    const taken = outcomes.filter((o) => !o.ok && o.kind === "slug_taken");

    assert.equal(winners.length, 1, "Expected exactly one winner");
    assert.equal(taken.length, 1, "Expected exactly one slug_taken");

    // Sequential duplicate also returns slug_taken cleanly.
    const third = await createProject({
      pool,
      ownerId,
      name: "App Three",
      slug: "race-app",
      repoUrl: "https://github.com/octocat/app-three",
    });
    assert.equal(third.ok, false);
    if (!third.ok) assert.equal(third.kind, "slug_taken");
  });

  it("creates queued deployments and lists them newest first", async () => {
    const ownerId = await seedUser();
    const created = await createProject({
      pool,
      ownerId,
      name: "List App",
      slug: "list-app",
      repoUrl: "https://github.com/octocat/list-app",
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    const d1 = await createQueuedDeployment({
      pool,
      projectId: created.project.id,
      commitSha: "sha-1",
      branch: "main",
    });
    const d2 = await createQueuedDeployment({
      pool,
      projectId: created.project.id,
      commitSha: "sha-2",
      branch: "main",
    });

    assert.equal(d1.status, "queued");
    assert.equal(d1.type, "deploy");

    const list = await listDeploymentsForProject(pool, created.project.id);
    assert.equal(list.length, 2);
    assert.equal(list[0].id, d2.id);
    assert.equal(list[1].id, d1.id);
  });

  it("records webhook delivery IDs idempotently", async () => {
    const ownerId = await seedUser();
    const created = await createProject({
      pool,
      ownerId,
      name: "Webhook App",
      slug: "webhook-app",
      repoUrl: "https://github.com/octocat/webhook-app",
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    const first = await recordWebhookDelivery({
      pool,
      deliveryId: "deliv-uuid-123",
      projectId: created.project.id,
    });
    assert.equal(first.recorded, true);
    assert.equal(first.kind, "recorded");

    const duplicate = await recordWebhookDelivery({
      pool,
      deliveryId: "deliv-uuid-123",
      projectId: created.project.id,
    });
    assert.equal(duplicate.recorded, false);
    assert.equal(duplicate.kind, "already_seen");
  });
});
