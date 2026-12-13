import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { attempts, exams } from "../../../../db/schema";
import { settings } from "@/lib/contracts/core";
import { connectDatabase } from "@/server/database";
import { databaseUrl, identities, login, request, serverLogs } from "./helpers";

/**
 * A fixture transaction whose insert fails must fail cleanly and leave its connection usable. Before
 * src/server/dev/pglite-queue.ts dropped PGlite's extra ReadyForQuery after a mid-batch error, the transaction's ROLLBACK
 * took the early one and the next query on that connection was ended early by the second: it got no rows, and its real
 * replies raised "Received unexpected commandComplete message from backend" (with _txStatus 'E') on the client.
 */
describe("a failed insert in a fixture transaction", () => {
  it("rejects with the real error, rolls back, and leaves the connection and the app usable", async () => {
    const { db, pool } = connectDatabase(databaseUrl);
    const title = `Failing fixture ${randomUUID()}`;
    try {
      const config = settings.parse({ sequentialReveal: false, openLimit: null });
      const now = Date.now();
      const failure = await db.transaction(async (tx) => {
        const [exam] = await tx.insert(exams).values({ examinerId: identities.examiner2, title, instructions: "", examType: "assignment",
          course: "CS-201", startsAt: new Date(now - 7_200_000), endsAt: new Date(now - 3_600_000), durationMin: 30, totalMarks: 5,
          status: "published", settings: config }).returning();
        // A real attempt needs an enrollment (attempt_sandbox_enrollment): this insert has none.
        await tx.insert(attempts).values({ examId: exam.id, candidateId: identities.candidate, status: "submitted",
          startedAt: new Date(now - 6_000_000), deadlineAt: new Date(now - 4_000_000), activeSessionId: randomUUID(), settings: config });
      }).then(() => null, (error: Error & { cause?: { constraint?: string } }) => error.cause?.constraint ?? error.message);
      expect(failure).toBe("attempt_sandbox_enrollment");

      // Nothing else uses this pool, so this is the connection the transaction ran on.
      const client = await pool.connect();
      const clientErrors: string[] = [];
      client.on("error", (error) => clientErrors.push(error.message));
      const next = await client.query("select $1::int as ok", [1]).then((result) => result.rows, (error: Error) => `error: ${error.message}`);
      // Late replies to a desynchronised query arrive after it has (wrongly) finished.
      await new Promise((resolve) => setTimeout(resolve, 300));
      const txStatus = (client as unknown as { _txStatus: string })._txStatus;
      client.release(clientErrors.length > 0);
      expect({ next, clientErrors, txStatus }).toEqual({ next: [{ ok: 1 }], clientErrors: [], txStatus: "I" });

      const { rows } = await pool.query("select count(*)::int as n from exams where title = $1", [title]);
      expect(rows).toEqual([{ n: 0 }]);
    } finally {
      await pool.end();
    }

    const vivas = await request("/api/candidate/vivas", { cookie: await login("candidate") });
    expect(vivas.status, serverLogs()).toBe(200);
  });
});
