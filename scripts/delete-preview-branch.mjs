#!/usr/bin/env node
// Deletes the Neon database branch the Vercel ↔ Neon integration created for a Git branch's preview deployments.
// Usage: NEON_API_KEY=... NEON_PROJECT_ID=... GIT_BRANCH=feature/x node scripts/delete-preview-branch.mjs
//
// Safety: it only ever deletes a branch named exactly "preview/<GIT_BRANCH>", and never the default (production)
// branch or a protected branch. A missing branch is not an error (the PR may never have had a preview).
const api = (process.env.NEON_API_HOST ?? "https://console.neon.tech") + "/api/v2";
const { NEON_API_KEY: key, NEON_PROJECT_ID: project, GIT_BRANCH: gitBranch } = process.env;

if (!key || !project || !gitBranch) {
  console.error("delete-preview-branch: NEON_API_KEY, NEON_PROJECT_ID and GIT_BRANCH are required.");
  process.exit(1);
}

async function neon(path, method = "GET") {
  const response = await fetch(`${api}/projects/${encodeURIComponent(project)}${path}`, {
    method, headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
  });
  if (!response.ok) throw new Error(`Neon API ${method} ${path} failed: HTTP ${response.status} ${(await response.text()).slice(0, 300)}`);
  return response.json();
}

const target = `preview/${gitBranch}`;
const { branches } = await neon("/branches").catch((error) => {
  console.error(`delete-preview-branch: ${error.message} (check the NEON_API_KEY secret).`);
  process.exit(1);
});
const previews = branches.filter(({ name }) => name.startsWith("preview/"));
const branch = branches.find(({ name }) => name === target);

if (!branch) {
  console.log(`No Neon branch named "${target}"; nothing to delete.`);
  console.log(previews.length ? `Preview branches that exist: ${previews.map(({ name }) => name).join(", ")}` : "There are no preview branches.");
  process.exit(0);
}
if (branch.default || branch.primary || branch.protected) {
  console.error(`Refusing to delete "${branch.name}": it is the default or a protected branch.`);
  process.exit(1);
}

await neon(`/branches/${encodeURIComponent(branch.id)}`, "DELETE");
console.log(`Deleted Neon branch "${branch.name}" (${branch.id}). ${previews.length - 1} other preview branch(es) remain.`);
