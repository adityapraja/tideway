import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { applyTransition, promoteToLive } from "./deployments.js";
import type { DeploymentStatus } from "./constants.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error(
    "TEST_DATABASE_URL is required for integration tests (must point to a dedicated test database like tideway_test)."
  );
}

// Safety guard: refuse to truncate anything that does not look like a test database.
const parsedUrl = new URL(testDatabaseUrl);
const dbName = parsedUrl.pathname.replace(/^\//, "");
if (!dbName.toLowerCase().includes("test")) {
  throw new Error(
    `Refusing to run integration tests against database "${dbName}": database name must contain "test" to protect dev data.`
  );
}

let pool: pg.Pool;

async function resetDatabase(): Promise<void> {
  await pool.query(
    "TRUNCATE TABLE log_archive, webhook_deliveries, deployments, env_vars, projects, users RESTART IDENTITY CASCADE"
  );
}

async function seedProject(): Promise<{ userId: string; projectId: string }> {
  const userRes = await pool.query<{ id: string }>(
    `INSERT INTO users (github_id, handle) VALUES ($1, $2) RETURNING id`,
    [1001, "tester"]
  );
  const userId = userRes.rows[0].id;

  const projectRes = await pool.query<{ id: string }>(
    `INSERT INTO projects (owner_id, name, slug, repo_url)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [userId, "Demo App", "demo-app", "https://github.com/example/demo-app"]
  );
  return { userId, projectId: projectRes.rows[0].id };
}

async function seedDeployment(
  projectId: string,
  status: DeploymentStatus = "queued",
  commitSha = "abc123"
): Promise<string> {
  const res = await pool.query<{ id: string }>(
    `INSERT INTO deployments (project_id, commit_sha, branch, status)
     VALUES ($1, $2, 'main', $3) RETURNING id`,
    [projectId, commitSha, status]
  );
  return res.rows[0].id;
}

describe("deployments integration (real Postgres)", () => {
  before(() => {
    pool = new pg.Pool({ connectionString: testDatabaseUrl, max: 25 });
  });

  after(async () => {
    await pool.end();
  });

  beforeEach(async () => {
    await resetDatabase();
  });

  // Test 1: Happy path — queued -> building -> deploying -> live.
  it("1. walks the happy path from queued to live", async () => {
    const { projectId } = await seedProject();
    const depId = await seedDeployment(projectId, "queued");

    const r1 = await applyTransition({
      pool,
      deploymentId: depId,
      from: "queued",
      to: "building",
    });
    assert.equal(r1.ok, true);
    if (r1.ok) assert.equal(r1.deployment.status, "building");

    const r2 = await applyTransition({
      pool,
      deploymentId: depId,
      from: "building",
      to: "deploying",
    });
    assert.equal(r2.ok, true);
    if (r2.ok) assert.equal(r2.deployment.status, "deploying");

    const r3 = await promoteToLive({ pool, deploymentId: depId, projectId });
    assert.equal(r3.ok, true);
    if (r3.ok) {
      assert.equal(r3.deployment.status, "live");
      assert.equal(r3.supersededDeployment, null);
    }
  });

  // Test 2: Illegal moves rejected and DB row stays untouched.
  it("2. rejects queued -> live without modifying the row", async () => {
    const { projectId } = await seedProject();
    const depId = await seedDeployment(projectId, "queued");

    const res = await applyTransition({
      pool,
      deploymentId: depId,
      from: "queued",
      to: "live",
    });
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.kind, "illegal");

    const row = await pool.query<{ status: string }>(
      "SELECT status FROM deployments WHERE id = $1",
      [depId]
    );
    assert.equal(row.rows[0].status, "queued");
  });

  // Test 3: Two concurrent callers racing on one queued deployment.
  it("3. allows exactly one winner when building and cancel race", async () => {
    const { projectId } = await seedProject();
    const depId = await seedDeployment(projectId, "queued");

    // Promise.all dispatches both UPDATEs to Postgres in parallel over separate pool connections.
    const [buildRes, cancelRes] = await Promise.all([
      applyTransition({
        pool,
        deploymentId: depId,
        from: "queued",
        to: "building",
      }),
      applyTransition({
        pool,
        deploymentId: depId,
        from: "queued",
        to: "cancelled",
      }),
    ]);

    const outcomes = [buildRes, cancelRes];
    const winners = outcomes.filter((o) => o.ok);
    const losers = outcomes.filter((o) => !o.ok);

    assert.equal(winners.length, 1, "Expected exactly one winner");
    assert.equal(losers.length, 1, "Expected exactly one loser");
    assert.equal(losers[0].kind, "lost_race");

    const row = await pool.query<{ status: string }>(
      "SELECT status FROM deployments WHERE id = $1",
      [depId]
    );
    assert.equal(row.rows[0].status, winners[0].deployment.status);
  });

  // Test 4: 20 simultaneous racers, repeated 10 times to expose flaky timing bugs.
  it("4. allows exactly one winner among 20 simultaneous callers (repeated 10x)", async () => {
    const { projectId } = await seedProject();

    for (let round = 0; round < 10; round++) {
      const depId = await seedDeployment(projectId, "queued", `sha-${round}`);

      const results = await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          applyTransition({
            pool,
            deploymentId: depId,
            from: "queued",
            to: i % 2 === 0 ? "building" : "cancelled",
          })
        )
      );

      const winners = results.filter((r) => r.ok);
      const lostRace = results.filter(
        (r) => !r.ok && r.kind === "lost_race"
      );

      assert.equal(
        winners.length,
        1,
        `Round ${round}: expected 1 winner, got ${winners.length}`
      );
      assert.equal(
        lostRace.length,
        19,
        `Round ${round}: expected 19 lost_race, got ${lostRace.length}`
      );
    }
  });

  // Test 5: Promoting a second deployment supersedes the first; DB blocks 2 live rows.
  it("5. enforces exactly one live deployment per project", async () => {
    const { projectId } = await seedProject();
    const dep1 = await seedDeployment(projectId, "deploying", "sha-1");
    const dep2 = await seedDeployment(projectId, "deploying", "sha-2");

    const p1 = await promoteToLive({ pool, deploymentId: dep1, projectId });
    assert.equal(p1.ok, true);

    const p2 = await promoteToLive({ pool, deploymentId: dep2, projectId });
    assert.equal(p2.ok, true);
    if (p2.ok) {
      assert.equal(p2.supersededDeployment?.id, dep1);
      assert.equal(p2.supersededDeployment?.status, "superseded");
    }

    const liveRows = await pool.query<{ id: string }>(
      "SELECT id FROM deployments WHERE project_id = $1 AND status = 'live'",
      [projectId]
    );
    assert.equal(liveRows.rowCount, 1);
    assert.equal(liveRows.rows[0].id, dep2);

    // Direct SQL bypass MUST be refused by the partial unique index.
    await assert.rejects(
      () =>
        pool.query(
          `INSERT INTO deployments (project_id, commit_sha, branch, status)
           VALUES ($1, 'sha-bad', 'main', 'live')`,
          [projectId]
        ),
      /idx_deployments_one_live_per_project/
    );
  });

  // Test 6: Atomic promotion — if promoting target fails, old live row stays live.
  it("6. rolls back promotion atomically when target is not in deploying state", async () => {
    const { projectId } = await seedProject();
    const liveDep = await seedDeployment(projectId, "live", "sha-live");
    const cancelledDep = await seedDeployment(
      projectId,
      "cancelled",
      "sha-cancelled"
    );

    const res = await promoteToLive({
      pool,
      deploymentId: cancelledDep,
      projectId,
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.kind, "lost_race");
      assert.equal(res.actualStatus, "cancelled");
    }

    // Crucial check: the previously live deployment MUST STILL be live!
    const oldRow = await pool.query<{ status: string }>(
      "SELECT status FROM deployments WHERE id = $1",
      [liveDep]
    );
    assert.equal(oldRow.rows[0].status, "live");
  });

  // Test 7: Terminal states are final.
  it("7. refuses any transition out of a failed deployment", async () => {
    const { projectId } = await seedProject();
    const depId = await seedDeployment(projectId, "failed");

    const res = await applyTransition({
      pool,
      deploymentId: depId,
      from: "failed",
      to: "queued",
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.kind, "illegal");
      assert.equal(res.code, "TERMINAL_STATUS");
    }

    const row = await pool.query<{ status: string }>(
      "SELECT status FROM deployments WHERE id = $1",
      [depId]
    );
    assert.equal(row.rows[0].status, "failed");
  });

  // Test 8: Moving to failed requires a non-empty reason.
  it("8. rejects moving to failed without a reason", async () => {
    const { projectId } = await seedProject();
    const depId = await seedDeployment(projectId, "building");

    const resMissing = await applyTransition({
      pool,
      deploymentId: depId,
      from: "building",
      to: "failed",
    });
    assert.equal(resMissing.ok, false);
    if (!resMissing.ok) {
      assert.equal(resMissing.kind, "illegal");
      assert.equal(resMissing.code, "FAILURE_REASON_REQUIRED");
    }

    const resBlank = await applyTransition({
      pool,
      deploymentId: depId,
      from: "building",
      to: "failed",
      failureReason: "   ",
    });
    assert.equal(resBlank.ok, false);

    const row = await pool.query<{ status: string }>(
      "SELECT status FROM deployments WHERE id = $1",
      [depId]
    );
    assert.equal(row.rows[0].status, "building");
  });

  // Test 9: Timestamps are set correctly by Postgres and started_at is never overwritten.
  it("9. sets started_at and finished_at properly and preserves started_at", async () => {
    const { projectId } = await seedProject();
    const depId = await seedDeployment(projectId, "queued");

    const initial = await pool.query<{
      started_at: Date | null;
      finished_at: Date | null;
    }>("SELECT started_at, finished_at FROM deployments WHERE id = $1", [
      depId,
    ]);
    assert.equal(initial.rows[0].started_at, null);
    assert.equal(initial.rows[0].finished_at, null);

    const building = await applyTransition({
      pool,
      deploymentId: depId,
      from: "queued",
      to: "building",
    });
    assert.equal(building.ok, true);
    if (!building.ok) return;
    assert.ok(building.deployment.started_at instanceof Date);
    assert.equal(building.deployment.finished_at, null);
    const originalStartedAt = building.deployment.started_at.getTime();

    const failed = await applyTransition({
      pool,
      deploymentId: depId,
      from: "building",
      to: "failed",
      failureReason: "Dockerfile missing",
    });
    assert.equal(failed.ok, true);
    if (!failed.ok) return;
    assert.equal(
      failed.deployment.started_at?.getTime(),
      originalStartedAt,
      "started_at must never be overwritten"
    );
    assert.ok(failed.deployment.finished_at instanceof Date);
    assert.equal(failed.deployment.failure_reason, "Dockerfile missing");
  });
});
