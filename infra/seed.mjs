import pg from "pg";

const ALLOWED_LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

function assertLocalDevDatabase(databaseUrl) {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to seed: NODE_ENV is 'production'.");
  }

  let parsed;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new Error("Refusing to seed: DATABASE_URL is not a valid URL.");
  }

  const host = parsed.hostname.toLowerCase();
  const dbName = parsed.pathname.replace(/^\//, "").toLowerCase();

  if (!ALLOWED_LOCAL_HOSTS.has(host)) {
    throw new Error(
      `Refusing to seed non-local host "${host}". Only localhost/127.0.0.1/::1 are allowed.`
    );
  }

  if (!dbName || dbName.includes("prod") || dbName.includes("test")) {
    throw new Error(
      `Refusing to seed database "${dbName}". Seed script targets the local dev database only.`
    );
  }
}

async function seed() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error("DATABASE_URL is required");
    process.exit(1);
  }

  assertLocalDevDatabase(databaseUrl);

  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();

  try {
    await client.query("BEGIN");

    // 1. Seed a sample dev user (idempotent by github_id).
    await client.query(
      `INSERT INTO users (github_id, handle, role)
       VALUES (100001, 'dev-user', 'developer')
       ON CONFLICT (github_id) DO NOTHING`
    );
    const userRes = await client.query(
      "SELECT id FROM users WHERE github_id = 100001"
    );
    const ownerId = userRes.rows[0].id;

    // 2. Seed two sample projects (idempotent by slug).
    const projects = [
      {
        name: "Demo Web",
        slug: "demo-web",
        repoUrl: "https://github.com/example/demo-web",
        branch: "main",
      },
      {
        name: "Demo API",
        slug: "demo-api",
        repoUrl: "https://github.com/example/demo-api",
        branch: "main",
      },
    ];

    const projectIds = {};
    for (const p of projects) {
      await client.query(
        `INSERT INTO projects (owner_id, name, slug, repo_url, branch)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (slug) DO NOTHING`,
        [ownerId, p.name, p.slug, p.repoUrl, p.branch]
      );
      const res = await client.query(
        "SELECT id FROM projects WHERE slug = $1",
        [p.slug]
      );
      projectIds[p.slug] = res.rows[0].id;
    }

    // 3. Seed sample deployments in varied states only if each project has none yet.
    const webCount = await client.query(
      "SELECT COUNT(*)::int AS count FROM deployments WHERE project_id = $1",
      [projectIds["demo-web"]]
    );
    if (webCount.rows[0].count === 0) {
      await client.query(
        `INSERT INTO deployments (project_id, commit_sha, branch, status, image_tag, failure_reason, started_at, finished_at)
         VALUES
           ($1, '1111111', 'main', 'superseded', 'tideway/demo-web:seed-1', NULL, now() - interval '2 hours', now() - interval '1 hour 55 minutes'),
           ($1, '2222222', 'main', 'live', 'tideway/demo-web:seed-2', NULL, now() - interval '1 hour', now() - interval '55 minutes'),
           ($1, '3333333', 'main', 'queued', NULL, NULL, NULL, NULL)`,
        [projectIds["demo-web"]]
      );
    }

    const apiCount = await client.query(
      "SELECT COUNT(*)::int AS count FROM deployments WHERE project_id = $1",
      [projectIds["demo-api"]]
    );
    if (apiCount.rows[0].count === 0) {
      await client.query(
        `INSERT INTO deployments (project_id, commit_sha, branch, status, image_tag, failure_reason, started_at, finished_at)
         VALUES
           ($1, '4444444', 'main', 'failed', NULL, 'Dockerfile missing at repository root', now() - interval '30 minutes', now() - interval '29 minutes'),
           ($1, '5555555', 'main', 'building', NULL, NULL, now() - interval '2 minutes', NULL)`,
        [projectIds["demo-api"]]
      );
    }

    await client.query("COMMIT");
    console.log("Seeded local dev database: demo-web and demo-api are ready.");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    await client.end();
  }
}

seed().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
