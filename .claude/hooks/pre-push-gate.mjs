// Pre-push gate.
//
// Adapted from Compass's gate. Claude Code runs this before every shell
// command it wants to execute. It ignores everything except a `git push`. On a
// push it runs lint, the deterministic suites and the build, and refuses the
// push if any of them fail.
//
// Why this exists: Railway deploys main, and the suites encode the hard rules
// (PHI screen, inhibitory learning framing, sign-in rules). A branch push that
// fails them is a pull request that would fail them on merge.
//
// ANTHROPIC_API_KEY is deliberately stripped from the child environment so the
// gate never makes a paid model call. The grader eval suite (PR 5) is a live,
// deliberate run and is not part of this gate.
//
// Every run writes .claude/last-gate.json so the result is verifiable after
// the fact rather than taken on trust.

import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..");
const APP = resolve(ROOT, "academy");
const STAMP = resolve(ROOT, ".claude", "last-gate.json");

function stamp(obj) {
  try {
    writeFileSync(STAMP, JSON.stringify({ at: new Date().toISOString(), ...obj }, null, 2));
  } catch {
    // A stamp we cannot write is not a reason to block a good push.
  }
}

let payload = {};
try {
  payload = JSON.parse(readFileSync(0, "utf8") || "{}");
} catch {
  payload = {};
}

const command = String((payload.tool_input && payload.tool_input.command) || "");

// Match a push at the start of the command or after a separator, so that
// `git commit -m "push the gate"` does not trip it. Over-matching is harmless
// here; it only means the suites run when they did not need to.
const IS_PUSH = /(^|[;&|]\s*)git\s+(-\S+\s+)*push\b/.test(command);
if (!IS_PUSH) process.exit(0);

// Documentation-only pushes skip the suites. If the comparison fails for any
// reason the gate runs in full, because "I could not tell" must not read as
// "nothing to check."
function docsOnly() {
  const r = spawnSync("git", ["diff", "--name-only", "origin/main...HEAD"], {
    cwd: ROOT, encoding: "utf8", shell: true,
  });
  if (r.status !== 0) return false;
  const files = r.stdout.split("\n").map(s => s.trim()).filter(Boolean);
  if (files.length === 0) return false;
  return files.every(f => f.endsWith(".md") || f === ".gitignore");
}

if (docsOnly()) {
  stamp({ result: "skipped", reason: "documentation only, no code changed" });
  process.exit(0);
}

const env = { ...process.env };
delete env.ANTHROPIC_API_KEY;
env.FORCE_COLOR = "0";

const STEPS = [
  ["lint", "npx", ["eslint", "."]],
  // PHI screen, habituation guard, sessions, sign-in rules, schema, and the
  // source scan (free-text notice, no em dashes, no server imports in client
  // code). One process per suite; see scripts/run-tests.mjs.
  ["suites", "npm", ["test"]],
  ["build", "npm", ["run", "build"]],
];

const ran = [];

for (const [label, cmd, args] of STEPS) {
  const r = spawnSync(cmd, args, {
    cwd: APP, env, encoding: "utf8", shell: true, maxBuffer: 32 * 1024 * 1024,
  });
  const out = `${r.stdout || ""}${r.stderr || ""}`;
  if (r.status !== 0) {
    ran.push({ step: label, status: "FAILED" });
    stamp({ result: "blocked", failed: label, steps: ran });
    const tail = out.split("\n").slice(-40).join("\n");
    process.stderr.write(
      `PUSH BLOCKED. The ${label} step failed.\n` +
      `Fix the failure and try again. Do not work around this gate.\n\n` +
      `Last 40 lines of ${label}:\n${tail}\n`
    );
    process.exit(2);
  }
  ran.push({ step: label, status: "passed" });
}

stamp({ result: "passed", steps: ran, note: "deterministic suites only, no model calls" });
process.exit(0);
