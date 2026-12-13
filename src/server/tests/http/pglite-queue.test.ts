import { setTimeout as delay } from "node:timers/promises";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { Client } from "pg";
import { expect, it } from "vitest";
import { keepBatchesTogether } from "./pglite-queue";

it("test database: queries queued behind another connection's transaction each get their own statement and rows", async () => {
  const engine = await PGlite.create();
  const socket = new PGLiteSocketServer({ db: engine, port: 0, host: "127.0.0.1", maxConnections: 5 });
  keepBatchesTogether(socket);
  await socket.start();
  const url = `postgresql://test:test@${socket.getServerConn()}/postgres`;
  const [holder, lookup, other] = [new Client(url), new Client(url), new Client(url)];
  try {
    for (const client of [holder, lookup, other]) await client.connect();
    await holder.query("create table people (id int primary key, active boolean); create table visits (id int primary key, person int)");
    await holder.query("insert into people values (7, true)");
    for (let round = 0; round < 10; round++) {
      // Like a request's transaction while two other requests run their own parameterised queries.
      await holder.query("begin");
      const person = lookup.query("select id, active from people where id = $1", [7]);
      const visits = other.query("select id, person from visits where id = $1", [7]);
      await delay(10); // both batches are now queued behind the open transaction
      await holder.query("commit");
      expect((await person).rows).toEqual([{ id: 7, active: true }]);
      expect((await visits).rows).toEqual([]);
    }
  } finally {
    for (const client of [holder, lookup, other]) await client.end().catch(() => {});
    await socket.stop();
    await engine.close();
  }
});
