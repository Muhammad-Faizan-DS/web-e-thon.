import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { hash } from "bcryptjs";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { TestProject } from "vitest/node";
import { connectDatabase } from "../../database";
import { keepBatchesTogether } from "./pglite-queue";
import { users } from "../../../../db/schema";

/** What every HTTP test file receives (read with `inject`). */
declare module "vitest" {
  export interface ProvidedContext {
    http: { base: string; databaseUrl: string; password: string; cronSecret: string; identities: Record<string, string>; logFile: string };
  }
}

async function freePort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No local test port.");
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return address.port;
}

/**
 * Starts ONE in-memory Postgres (PGlite) and ONE Next.js dev server for all HTTP test files, seeds five accounts,
 * and shares the details with the tests. The files then run one after another against it (see vitest.config.ts).
 */
export default async function setup(project: TestProject) {
  const password = randomBytes(20).toString("hex");
  const cronSecret = randomBytes(32).toString("hex");
  const logFile = ".next-check/test-server.log";
  mkdirSync(".next-check", { recursive: true });
  let logs = "";

  const engine = await PGlite.create();
  const socket = new PGLiteSocketServer({ db: engine, port: 0, host: "127.0.0.1", maxConnections: 10 });
  keepBatchesTogether(socket); // every connection shares one PGlite session: see pglite-queue.ts
  await socket.start();
  const databaseUrl = `postgresql://test:test@${socket.getServerConn()}/postgres`;
  const { db, pool } = connectDatabase(databaseUrl);
  let identities: Record<string, string>;
  try {
    await migrate(db, { migrationsFolder: "db/migrations" });
    const passwordHash = await hash(password, 4);
    const accounts = await db.insert(users).values([
      { role: "admin", name: "Administrator", email: "admin@example.test", passwordHash },
      { role: "examiner", name: "Examiner", email: "examiner@example.test", passwordHash },
      { role: "examiner", name: "Other examiner", email: "examiner2@example.test", passwordHash },
      { role: "candidate", name: "Candidate", email: "candidate@example.test", passwordHash },
      { role: "candidate", name: "Other candidate", email: "candidate2@example.test", passwordHash },
    ]).returning({ email: users.email, id: users.id });
    identities = Object.fromEntries(accounts.map(({ email, id }) => [email.split("@")[0], id]));
  } finally {
    await pool.end();
  }

  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const require = createRequire(import.meta.url);
  const app = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "dev", "--hostname", "127.0.0.1", "--port", String(port)], {
    env: { ...process.env, NODE_ENV: "development", SECUREEXAM_ISOLATED_BUILD: "1", NEXT_TELEMETRY_DISABLED: "1", DATABASE_URL: databaseUrl,
      AUTH_SECRET: randomBytes(32).toString("hex"), AUTH_URL: base, CRON_SECRET: cronSecret },
    windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  });
  const record = (data: unknown) => { logs = (logs + String(data)).slice(-8_000); writeFileSync(logFile, logs); };
  app.stdout?.on("data", record);
  app.stderr?.on("data", record);

  const teardown = async () => {
    // PGlite's WebAssembly runtime writes process.exitCode (0) when its Postgres shuts down, which would hide the failure
    // code Vitest has already set and make `pnpm test` exit 0 with failing tests. Keep whatever code was there before.
    const exitCode = process.exitCode;
    try {
      if (app.exitCode === null) { const exited = once(app, "exit"); app.kill(); await exited; }
      await socket.stop();
      await engine.close();
    } finally {
      process.exitCode = exitCode;
    }
  };
  for (let i = 0; i < 100; i++) {
    if (app.exitCode !== null) break;
    const response = await fetch(`${base}/api/auth/csrf`).catch(() => null);
    if (response?.ok) {
      project.provide("http", { base, databaseUrl, password, cronSecret, identities, logFile });
      return teardown;
    }
    await delay(150);
  }
  await teardown();
  throw new Error(`Next.js test server did not start.\n${logs}`);
}
