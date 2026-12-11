#!/usr/bin/env node
// Runs before `next build`. On Vercel preview deployments only, it applies db/migrations to the preview's own
// Neon branch (created per deployment by the Neon integration), so a PR that adds a migration works on its preview.
// Production is never migrated here: production migrations stay a deliberate manual step (README, Deployment).
//
// Safety net: if PRODUCTION_DB_ENDPOINT (the Neon endpoint id of the production database, e.g. "ep-xxx-123") is set
// and the preview's DATABASE_URL points at it, the build fails, so a preview can never run against live data.
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

if (process.env.VERCEL_ENV !== "preview") {
  console.log("preview-migrate: not a Vercel preview build, skipping.");
  process.exit(0);
}

const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) {
  console.error("preview-migrate: no DATABASE_URL on this preview. Is the Neon integration connected for Preview?");
  process.exit(1);
}

// Neon hosts look like ep-name-123456-pooler.region.aws.neon.tech; the endpoint id identifies the branch.
const endpoint = new URL(url).hostname.split(".")[0].replace(/-pooler$/, "");
const production = process.env.PRODUCTION_DB_ENDPOINT?.trim();
if (production && endpoint === production) {
  console.error(`preview-migrate: this preview points at the PRODUCTION database (${endpoint}). Refusing to build.`);
  console.error("Check that the Neon integration created a branch for this deployment (Storage → fairmark-db → Projects).");
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: url, max: 1 });
try {
  await migrate(drizzle(pool), { migrationsFolder: "db/migrations" });
  const { rows } = await pool.query("select count(*)::int as total from drizzle.__drizzle_migrations");
  console.log(`preview-migrate: branch ${endpoint} is up to date (${rows[0].total} migrations applied).`);
} catch (error) {
  console.error("preview-migrate: migration failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
