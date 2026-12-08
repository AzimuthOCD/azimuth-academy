// Tiny assertion harness. Plain node, no test runner, same as Compass.
let failed = 0;
let passed = 0;
export function check(name, cond, detail = "") {
  if (cond) {
    passed++;
  } else {
    failed++;
    console.error(`  FAIL ${name}${detail ? `\n       ${detail}` : ""}`);
  }
}
export function done(suite) {
  console.log(`${failed ? "FAILED" : "ok"}  ${suite}: ${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
}
