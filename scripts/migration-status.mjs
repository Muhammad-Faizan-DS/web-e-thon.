#!/usr/bin/env node
// Prints how many migrations the database has applied versus how many exist in db/migrations, and which are pending.
// Never prints the connection string. With --require-current it exits non-zero unless the database is up to date.
import { readFileSync } from "node:fs";
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("migration-status: DATABASE_URL is not set.");
  process.exit(1);
}

const { entries } = JSON.parse(readFileSync(new URL("../db/migrations/meta/_journal.json", import.meta.url), "utf8"));
const host = new URL(url).hostname.split(".")[0];
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  // A brand-new database has no drizzle schema yet: treat it as nothing applied.
  const { rows: [{ exists }] } = await client.query("select to_regclass('drizzle.__drizzle_migrations') is not null as exists");
  const applied = exists ? (await client.query("select created_at from drizzle.__drizzle_migrations")).rows.map((row) => Number(row.created_at)) : [];
  const latest = Math.max(0, ...applied);
  const pending = entries.filter((entry) => entry.when > latest).map((entry) => entry.tag);
  console.log(`Database ${host}: ${applied.length} applied, ${entries.length} in the repository.`);
  console.log(pending.length ? `Pending: ${pending.join(", ")}` : "Up to date.");
  if (process.argv.includes("--require-current") && pending.length) process.exitCode = 1;
} finally {
  await client.end();
}
