import type { PGLiteSocketServer } from "@electric-sql/pglite-socket";

/**
 * Keeps each client's extended-protocol batch together on the shared PGlite session.
 *
 * PGLiteSocketServer runs every client connection on ONE Postgres session and queues their protocol messages one by
 * one. It keeps a client to itself only inside an explicit transaction (BEGIN … COMMIT). A parameterised query from
 * node-postgres is a batch of messages (Parse, Bind, Describe, Execute, Sync) using the session's single unnamed
 * statement. When two such batches wait behind a third client's transaction, the queue runs them interleaved: A's
 * Parse, B's Parse, then A's Bind, so A executes B's SQL with A's parameters and silently gets B's rows. In the HTTP
 * tests that turned a session lookup for an active user into zero rows: a 401 with nothing logged.
 *
 * This replaces the queue's scheduler on our server instance: a client that has started a batch keeps the session
 * until its Sync, as on a real Postgres where every connection has its own session. Everything else is unchanged.
 * The library keeps this queue internal, so its shape is checked here and an upgrade that changes it fails loudly.
 */
type Entry = { handlerId: number; message: Uint8Array; onData: (data: Uint8Array) => void; resolve: (bytes: number) => void; reject: (error: unknown) => void };
type Engine = { isInTransaction(): boolean; runExclusive<T>(run: () => Promise<T>): Promise<T>;
  execProtocolRawStream(message: Uint8Array, options: { onRawData: (data: Uint8Array) => void }): Promise<unknown> };
type Queue = { queue: Entry[]; processing: boolean; lastHandlerId: number | null; db: Engine;
  processQueue(): Promise<void>; clearQueueForHandler(handlerId: number): void };

/** Message types that open or continue an extended-protocol batch: Parse, Bind, Describe, Execute, Close, Flush. */
const batchMessages = new Set(["P", "B", "D", "E", "C", "H"].map((type) => type.charCodeAt(0)));

export function keepBatchesTogether(server: PGLiteSocketServer) {
  const queue = (server as unknown as { queryQueue?: Queue }).queryQueue;
  if (!queue || !Array.isArray(queue.queue) || typeof queue.processQueue !== "function" || typeof queue.clearQueueForHandler !== "function"
    || typeof queue.db?.isInTransaction !== "function" || typeof queue.db?.execProtocolRawStream !== "function") {
    throw new Error("PGLiteSocketServer's query queue changed shape: review src/server/tests/http/pglite-queue.ts.");
  }
  let batchOwner: number | null = null;

  queue.processQueue = async function processQueue(this: Queue) {
    if (this.processing || this.queue.length === 0) return;
    this.processing = true;
    try {
      while (this.queue.length > 0) {
        // A client mid-batch, or inside an explicit transaction, keeps the session; wait for its next message.
        const owner = batchOwner ?? (this.db.isInTransaction() ? this.lastHandlerId : null);
        const at = owner === null ? 0 : this.queue.findIndex(({ handlerId }) => handlerId === owner);
        if (at === -1) break;
        const [entry] = this.queue.splice(at, 1);
        batchOwner = batchMessages.has(entry.message[0]) ? entry.handlerId : null; // Sync, a simple Query and the rest end it
        let bytes = 0;
        try {
          await this.db.runExclusive(() => this.db.execProtocolRawStream(entry.message, { onRawData: (data) => { bytes += data.length; entry.onData(data); } }));
        } catch (error) {
          this.lastHandlerId = entry.handlerId;
          entry.reject(error);
          continue;
        }
        this.lastHandlerId = entry.handlerId;
        entry.resolve(bytes);
      }
    } finally {
      this.processing = false;
    }
  };

  // A client that disconnects mid-batch must not hold the session forever.
  const clear = queue.clearQueueForHandler;
  queue.clearQueueForHandler = function clearQueueForHandler(this: Queue, handlerId: number) {
    clear.call(this, handlerId);
    if (batchOwner === handlerId) {
      batchOwner = null;
      void this.processQueue();
    }
  };
}
