// Runs every suite as its own process so one suite's environment (DB_PATH,
// NODE_ENV) cannot leak into another. ANTHROPIC_API_KEY is removed so nothing
// here ever makes a paid model call.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const SUITES = [
  "phi-screen-test.mjs",
  "habituation-guard-test.mjs",
  "session-test.mjs",
  "auth-test.mjs",
  "schema-test.mjs",
  "source-scan-test.mjs",
  "ingest-test.mjs",
  "content-test.mjs",
  "generate-test.mjs",
  "learn-test.mjs",
  "explain-worked-test.mjs",
  "rehearsal-test.mjs",
  "eval-test.mjs",
  "supervision-test.mjs",
  "attitudes-test.mjs",
  "capstone-test.mjs",
  "maintenance-test.mjs",
  "drafts-test.mjs",
  "drafts-load-test.mjs",
];
const env = { ...process.env, NODE_NO_WARNINGS: "1" };
delete env.ANTHROPIC_API_KEY;
delete env.SESSION_SECRET;
delete env.NODE_ENV;

let failed = 0;
for (const s of SUITES) {
  const r = spawnSync(process.execPath, [path.join(here, s)], { env, encoding: "utf8" });
  process.stdout.write(r.stdout);
  process.stderr.write(r.stderr);
  if (r.status !== 0) failed++;
}
if (failed) {
  console.error(`\n${failed} suite(s) failed`);
  process.exit(1);
}
console.log("\nall suites passed");
