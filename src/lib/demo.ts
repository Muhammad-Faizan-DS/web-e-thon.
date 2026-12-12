/**
 * Demo mode: on in development, and on a deployment with SHOW_DEMO_ACCOUNTS=1 (e.g. the judged demo).
 * It shows the demo accounts on /login and the admin's "Create test exams" tool. Read on the server only.
 */
export function demoMode() {
  return process.env.NODE_ENV !== "production" || process.env.SHOW_DEMO_ACCOUNTS === "1";
}
