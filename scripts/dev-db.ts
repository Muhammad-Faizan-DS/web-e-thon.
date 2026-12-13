/**
 * A throwaway local Postgres for development: PGlite behind a socket server that node-postgres (and so the app,
 * drizzle-kit and the seed scripts) connects to like any Postgres server. Local dev only; never production.
 *
 *   pnpm db:dev                         in memory, gone when you stop it
 *   pnpm db:dev --data-dir .pglite      kept on disk between runs
 *   pnpm db:dev --port 54330            another port (default 54329; --host defaults to 127.0.0.1)
 *
 * It applies `keepBatchesTogether` (src/server/dev/pglite-queue.ts), without which parallel queries from different
 * connections can silently get each other's rows, and a failed query can leave its connection unusable.
 */
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { keepBatchesTogether } from "../src/server/dev/pglite-queue";

const { values } = parseArgs({
  options: {
    "data-dir": { type: "string" },
    host: { type: "string", default: "127.0.0.1" },
    port: { type: "string", default: "54329" },
    "max-connections": { type: "string", default: "20" },
  },
});
const port = Number(values.port);
const maxConnections = Number(values["max-connections"]);
if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error(`--port must be a port number, not "${values.port}".`);
if (!Number.isInteger(maxConnections) || maxConnections < 1) throw new Error("--max-connections must be a whole number of at least 1.");
const dataDir = values["data-dir"] ? resolve(values["data-dir"]) : undefined;

async function main() {
  const engine = await PGlite.create(dataDir ? { dataDir } : {});
  const server = new PGLiteSocketServer({ db: engine, host: values.host, port, maxConnections });
  keepBatchesTogether(server);
  await server.start();

  console.log(`PGlite is listening on ${server.getServerConn()} (${dataDir ? `data in ${dataDir}` : "in memory: data is lost when it stops"}).`);
  console.log(`DATABASE_URL=postgresql://test:test@${server.getServerConn()}/postgres`);
  console.log("Press Ctrl+C to stop.");

  let stopping = false;
  async function shutdown(signal: NodeJS.Signals) {
    if (stopping) {
      console.log(`${signal} again: exiting without a clean shutdown.`);
      process.exit(1);
    }
    stopping = true;
    console.log(`${signal}: closing connections and the database…`);
    try {
      await server.stop();
      // Writes any pending changes to --data-dir.
      await engine.close();
      process.exit(0);
    } catch (error) {
      console.error("Shutdown failed:", error);
      process.exit(1);
    }
  }
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
