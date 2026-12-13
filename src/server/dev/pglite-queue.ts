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
 *
 * It also fixes a PGlite protocol bug. When a message in a batch fails, Postgres skips the rest of the batch and sends
 * a single ReadyForQuery, in reply to the Sync. PGlite (0.4) sends one straight after the ErrorResponse as well (on
 * the failing Parse, Bind or Execute) and then the Sync's own. node-postgres takes the first one as the end of the
 * query and sends the client's next query; the second then ends that query early with no rows, and the query's real
 * replies arrive with nothing to receive them: "Received unexpected commandComplete message from backend", and the
 * client is unusable. So a ReadyForQuery sent in reply to a message in the middle of a batch is dropped.
 */

/** Frontend messages that continue an extended-query batch: Parse, Bind, Describe, Execute, Close, Flush. */
const continuesBatch = new Set(["P", "B", "D", "E", "C", "H"].map((type) => type.charCodeAt(0)));
const readyForQuery = "Z".charCodeAt(0);

/**
 * Passes a backend reply stream through to `send`, minus its ReadyForQuery messages. Backend messages are a type byte
 * and an int32 length (that counts itself), and a chunk can end part-way through one, so a partial message is held
 * until the rest arrives.
 */
export function withoutReadyForQuery(send: (data: Uint8Array) => void) {
  let pending = new Uint8Array(0);
  return (chunk: Uint8Array) => {
    const data = pending.length === 0 ? chunk : concat(pending, chunk);
    const kept: Uint8Array[] = [];
    let offset = 0;
    while (data.length - offset >= 5) {
      const end = offset + 1 + new DataView(data.buffer, data.byteOffset + offset + 1, 4).getInt32(0);
      if (end > data.length) break;
      if (data[offset] !== readyForQuery) kept.push(data.subarray(offset, end));
      offset = end;
    }
    pending = data.slice(offset);
    if (kept.length > 0) send(kept.length === 1 ? kept[0] : concat(...kept));
  };
}

function concat(...parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}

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
        const send = (data: Uint8Array) => { bytes += data.length; item.onData(data); };
        // Mid-batch, Postgres never sends ReadyForQuery: only the Sync that ends the batch gets one (see above).
        const onRawData = continuesBatch.has(item.message[0]) ? withoutReadyForQuery(send) : send;
        try {
          await this.db.runExclusive(() => this.db.execProtocolRawStream(item.message, { onRawData }));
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
