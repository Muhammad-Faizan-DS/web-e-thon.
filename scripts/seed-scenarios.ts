/**
 * Command-line version of the admin's "Create test exams" button (Activation keys page): one test exam per scenario
 * for candidate@example.test, printed with a fresh key each. `--camera` creates only the camera-checked ones.
 * The scenarios live in src/server/test-exams.ts. Keys depend on AUTH_SECRET, so use the app's AUTH_SECRET.
 */
import { randomUUID } from "node:crypto";
import { database } from "../src/server/database";
import { activationKeyFor } from "../src/server/paper";
import { createTestExams, demoCandidateEmail } from "../src/server/test-exams";

async function run() {
  if (process.env.NODE_ENV === "production") throw new Error("Run this from your machine, not inside the deployed app.");
  activationKeyFor(randomUUID()); // fails early with a clear message when AUTH_SECRET is missing
  const cameraOnly = process.argv.includes("--camera");
  try {
    const created = await createTestExams({ cameraOnly });
    const width = Math.max(...created.map((row) => row.title.length));
    console.log(`${cameraOnly ? "Camera-checked" : "Test"} exams for ${demoCandidateEmail}:`);
    for (const { title, key, test } of created) console.log(`  ${title.padEnd(width)}  ${(key ?? "no key needed").padEnd(19)}  ${test}`);
    console.log("Each run issues new keys and revokes the previous ones.");
  } finally {
    await database().$client.end();
  }
}

run().catch((error) => {
  console.error(error instanceof Error ? error.message : "Test exam seed failed.");
  process.exitCode = 1;
});
