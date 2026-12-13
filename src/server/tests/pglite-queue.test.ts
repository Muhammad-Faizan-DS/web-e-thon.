import { setTimeout as delay } from "node:timers/promises";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { Client } from "pg";
import { afterEach, describe, expect, it } from "vitest";
import { keepBatchesTogether } from "../dev/pglite-queue";

/**
 * Regression test for crossed parameterised queries on pglite-socket (see src/server/dev/pglite-queue.ts).
 * Deterministic: a third client holds a transaction open until both queries are queued, so both Parse messages are
 * waiting together when it commits. The library's FIFO scheduler then always alternates them: A's Parse, B's Parse,
 * A's Bind, B's Bind, …, A's Execute, B's Execute. B's Bind replaces the session's unnamed portal, so A's Execute runs
 * B's query with B's parameters and B's Execute finds that portal already finished: A gets B's row and B gets none.
 */
async function crossedQueries(patched: boolean) {
  const engine = await PGlite.create();
  const server = new PGLiteSocketServer({ db: engine, port: 0, host: "127.0.0.1", maxConnections: 10 });
  if (patched) keepBatchesTogether(server);
  await server.start();
  const url = `postgresql://test:test@${server.getServerConn()}/postgres`;
  const [holder, a, b] = [new Client(url), new Client(url), new Client(url)];
  cleanup = async () => {
    await Promise.allSettled([holder.end(), a.end(), b.end()]);
    await server.stop();
    await engine.close();
  };
  for (const client of [holder, a, b]) await client.connect();

  await holder.query("begin");
  const fromA = a.query("select 'A saw ' || $1::text as seen", ["a"]);
  const fromB = b.query("select 'B saw ' || $1::text as seen", ["b"]);
  for (let i = 0; server.getStats().queuedQueries < 2; i++) {
    if (i > 200) throw new Error("Both queries never reached the queue.");
    await delay(5);
  }
  await holder.query("commit");
  const results = await Promise.allSettled([fromA, fromB]);
  return results.map((result) => result.status === "fulfilled" ? result.value.rows[0]?.seen : String(result.reason));
}

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  // PGlite's WebAssembly runtime resets process.exitCode on shutdown; keep Vitest's.
  const exitCode = process.exitCode;
  await cleanup?.();
  cleanup = undefined;
  process.exitCode = exitCode;
});

describe("pglite-socket query queue", () => {
  it("crosses two parameterised queries without the fix (proves the test reproduces the bug)", async () => {
    expect(await crossedQueries(false)).toEqual(["B saw b", undefined]);
  });

  it("keeps each client's Parse … Sync batch together with keepBatchesTogether", async () => {
    expect(await crossedQueries(true)).toEqual(["A saw a", "B saw b"]);
  });

  it("serves many concurrent queries and transactions correctly", async () => {
    const engine = await PGlite.create();
    const server = new PGLiteSocketServer({ db: engine, port: 0, host: "127.0.0.1", maxConnections: 20 });
    keepBatchesTogether(server);
    await server.start();
    const url = `postgresql://test:test@${server.getServerConn()}/postgres`;
    const clients = Array.from({ length: 8 }, () => new Client(url));
    cleanup = async () => {
      await Promise.allSettled(clients.map((client) => client.end()));
      await server.stop();
      await engine.close();
    };
    for (const client of clients) await client.connect();
    await clients[0].query("create table counter (n int not null)");
    await clients[0].query("insert into counter values (0)");

    await Promise.all(clients.map(async (client, c) => {
      for (let i = 0; i < 25; i++) {
        if (i % 5 === 0) {
          await client.query("begin");
          await client.query("update counter set n = n + $1", [1]);
          await client.query("commit");
        } else {
          const { rows } = await client.query(`select $1::int * ${c + 2} as v, $2::text as tag`, [i, `c${c}`]);
          expect(rows).toEqual([{ v: i * (c + 2), tag: `c${c}` }]);
        }
      }
    }));
    const { rows } = await clients[0].query("select n from counter");
    expect(rows).toEqual([{ n: 8 * 5 }]);
  });
});
