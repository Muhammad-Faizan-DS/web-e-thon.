import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const resolve = { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } };

export default defineConfig({
  resolve,
  test: {
    projects: [
      // Pure backend logic: no server, no database.
      { resolve, test: { name: "unit", include: ["src/server/tests/*.test.ts"], environment: "node" } },
      // The HTTP API end to end. One dev server and one in-memory Postgres serve every file (http/server.setup.ts),
      // so the files run one after another; the first requests wait while the dev server compiles each route.
      { resolve, test: { name: "http", include: ["src/server/tests/http/*.test.ts"], environment: "node",
        globalSetup: ["src/server/tests/http/server.setup.ts"], fileParallelism: false, testTimeout: 60_000, hookTimeout: 90_000 } },
    ],
  },
});
