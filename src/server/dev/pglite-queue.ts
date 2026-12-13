import type { PGlite } from "@electric-sql/pglite";
import type { PGLiteSocketServer } from "@electric-sql/pglite-socket";

/**
 * Local dev and tests only. Production (Neon) is a real Postgres server and never goes through this.
 *
 * `@electric-sql/pglite-socket` serves every client connection from ONE PGlite session and runs their wire-protocol
 * messages one at a time from a shared queue. It only keeps the session for one client inside an explicit
 * `BEGIN … COMMIT`. A parameterised query from node-postgres is a batch of messages (Parse, Bind, Describe, Execute,
 * Sync) that uses the session's single unnamed statement and portal, and the queue lets other clients' messages in
 * between: A's Parse, B's Parse, A's Bind, B's Bind, … A then silently gets B's rows, or B gets none (an Auth.js session
 * lookup that finds no user, for example). Upgrading pglite-socket doesn't fix it.
 *
 * `keepBatchesTogether` replaces the queue's scheduler so a client that is part-way through a batch keeps the session
 * until its Sync, as well as for its whole transaction. Call it right after constructing the server.
 */

/** Frontend messages that continue an extended-query batch: Parse, Bind, Describe, Execute, Close, Flush. */
const continuesBatch = new Set(["P", "B", "D", "E", "C", "H"].map((type) => type.charCodeAt(0)));

type Queued = { handlerId: number; message: Uint8Array; onData: (data: Uint8Array) => void;
  resolve: (bytes: number) => void; reject: (error: unknown) => void };

/** The private parts of pglite-socket 0.1's query queue that the scheduler uses. */
type QueryQueue = {
  queue: Queued[];
  processing: boolean;
  lastHandlerId: number | null;
  db: PGlite;
  processQueue: () => Promise<void>;
  clearQueueForHandler: (handlerId: number) => void;
};

export function keepBatchesTogether(server: PGLiteSocketServer) {
  const queue = (server as unknown as { queryQueue?: QueryQueue }).queryQueue;
  if (!queue || !Array.isArray(queue.queue) || typeof queue.processQueue !== "function"
    || typeof queue.clearQueueForHandler !== "function" || !("lastHandlerId" in queue)) {
    throw new Error("keepBatchesTogether: @electric-sql/pglite-socket's query queue has changed shape; update src/server/dev/pglite-queue.ts.");
  }
  /** The client that is part-way through a batch, if any. */
  let midBatch: number | null = null;

  queue.processQueue = async function processQueue() {
    if (this.processing || this.queue.length === 0) return;
    this.processing = true;
    try {
      while (this.queue.length > 0) {
        const owner = midBatch ?? (this.db.isInTransaction() ? this.lastHandlerId : null);
        const index = owner === null ? 0 : this.queue.findIndex((item) => item.handlerId === owner);
        // The owner's next message hasn't arrived yet. Its enqueue() restarts processing.
        if (index === -1) break;
        const [item] = this.queue.splice(index, 1);
        let bytes = 0;
        try {
          await this.db.runExclusive(() => this.db.execProtocolRawStream(item.message, {
            onRawData: (data) => { bytes += data.length; item.onData(data); },
          }));
        } catch (error) {
          // The socket handler closes this connection, which releases its hold (see clearQueueForHandler below).
          item.reject(error);
          continue;
        }
        this.lastHandlerId = item.handlerId;
        midBatch = continuesBatch.has(item.message[0]) ? item.handlerId : null;
        item.resolve(bytes);
      }
    } finally {
      // The library's own scheduler returns early on an error and leaves `processing` set, which stalls every client.
      this.processing = false;
    }
  };

  // A client that disconnects part-way through a batch must not keep the session.
  const clearQueueForHandler = queue.clearQueueForHandler;
  queue.clearQueueForHandler = function (handlerId) {
    clearQueueForHandler.call(this, handlerId);
    if (midBatch === handlerId) {
      midBatch = null;
      void this.processQueue();
    }
  };
}
