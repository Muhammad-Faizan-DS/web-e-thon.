import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { afterAll, expect, inject } from "vitest";

/** Shared by the HTTP test files: the running test server (started once in server.setup.ts) and small helpers. */
export const { base, password, cronSecret, identities, logFile, databaseUrl } = inject("http");

/** Direct database access for setting up edge cases (moving a clock back, reading a stored value). */
export const db = new Pool({ connectionString: databaseUrl, max: 2 });
afterAll(() => db.end());

/** The last few kilobytes of the test server's output, printed when a test fails. */
export const serverLogs = () => { try { return readFileSync(logFile, "utf8"); } catch { return ""; } };

export function cookies(response: Response) {
  return response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
}

export async function login(account: string) {
  const csrf = await fetch(`${base}/api/auth/csrf`);
  const { csrfToken } = await csrf.json();
  const response = await fetch(`${base}/api/auth/callback/credentials`, {
    method: "POST",
    headers: { cookie: cookies(csrf), "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ csrfToken, email: `${account}@example.test`, password }),
    redirect: "manual",
  });
  const cookie = cookies(response);
  expect(cookie).toMatch(/authjs\.session-token=/);
  return cookie;
}

export async function request(path: string, options: { cookie?: string; method?: string; data?: object; headers?: Record<string, string> } = {}) {
  const { cookie, method = "GET", data, headers } = options;
  const response = await fetch(base + path, {
    method,
    headers: { ...(cookie ? { cookie } : {}), ...(data === undefined ? {} : { "content-type": "application/json" }), ...headers },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  return { status: response.status, ...(await response.json()) };
}

export function expectCode(response: object, status: number, code: string) {
  expect(response).toMatchObject({ status, error: { code } });
}

/** Acknowledge the rules screen so the server clock starts and the activation key is consumed. */
export async function beginRules(cookie: string, attemptId: string) {
  const began = await request(`/api/attempts/${attemptId}/begin`, {
    cookie, method: "POST", data: { takeover: true, deviceCheck: true },
  });
  expect(began.status, JSON.stringify(began)).toBe(200);
  expect(began.data.awaitingRules).toBe(false);
  return began;
}

/** Minimal valid JPEG data URL used by camera gate / integrity frame tests. */
export const testJpeg = "data:image/jpeg;base64," + Buffer.from([0xff, 0xd8, 0x00, 0xff, 0xd9]).toString("base64");

/** Server-side camera gate attestation so startAttempt does not trust a client `cameraReady` flag. */
export async function passCameraGate(cookie: string, examPath: string) {
  const gated = await request(examPath + "/camera-ready", { cookie, method: "POST", data: { frame: testJpeg } });
  expect(gated.status, JSON.stringify(gated)).toBe(200);
  return gated;
}

/** A draft exam owned by `examiner`, open from 30 s ago for 10 minutes, with its first section's URLs. */
export async function createDraft(examiner: string, fields: object) {
  const now = Date.now();
  const made = await request("/api/exams", { cookie: examiner, method: "POST", data: {
    startsAt: new Date(now - 30_000).toISOString(), endsAt: new Date(now + 600_000).toISOString(), durationMin: 5, ...fields,
  } });
  expect(made.status, JSON.stringify(made)).toBe(201);
  const examId = made.data.id;
  const exam = "/api/exams/" + examId;
  const sections = await request(exam + "/sections", { cookie: examiner });
  expect(sections.status).toBe(200);
  const sectionId = sections.data[0].id as string;
  const section = exam + "/sections/" + sectionId;
  return { exam, examId, sectionId, questions: section + "/questions", imports: section + "/import" };
}

/** Publishes a draft, enrols candidate2 and issues their key; `start` creates the attempt and acknowledges rules (clock + key). */
export async function activate(examiner: string, { exam, examId }: Awaited<ReturnType<typeof createDraft>>) {
  const published = await request(exam + "/publish", { cookie: examiner, method: "POST" });
  expect(published.status, JSON.stringify(published)).toBe(200);
  const enrolled = await request(exam + "/enrollments", { cookie: examiner, method: "POST", data: { candidates: [{ candidateId: identities.candidate2 }] } });
  expect(enrolled.status).toBe(200);
  const enrollmentId = enrolled.data[0].id;
  const keys = await request(exam + "/keys", { cookie: examiner, method: "POST", data: { enrollmentIds: [enrollmentId] } });
  expect(keys.status).toBe(201);
  return {
    exam, examId, enrollmentId, key: keys.data[0].key as string,
    /** Creates the attempt only (rules screen still open: key unused, clock not started). */
    open: (candidate: string, key = keys.data[0].key) => request(exam + "/attempts", {
      cookie: candidate, method: "POST", data: { deviceCheck: true, key },
    }),
    /** Creates the attempt and acknowledges rules so answering tests can proceed. */
    start: async (candidate: string, key = keys.data[0].key) => {
      const opened = await request(exam + "/attempts", { cookie: candidate, method: "POST", data: { deviceCheck: true, key } });
      if (opened.status !== 201) return opened;
      const began = await request(`/api/attempts/${opened.data.id}/begin`, {
        cookie: candidate, method: "POST", data: { takeover: true, deviceCheck: true },
      });
      if (began.status !== 200) return began;
      return { ...began, status: 201, data: { ...opened.data, ...began.data, awaitingRules: false } };
    },
  };
}
