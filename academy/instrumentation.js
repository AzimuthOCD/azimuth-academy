// Runs once when the server starts.
//
// 1. Curriculum import, then the attitudes check items.
// 2. Generation jobs left running by the last process.
//
// Loads the committed curriculum into the database as drafts, so a fresh
// Railway volume has the deck's chunks in the review queue without anyone
// opening a shell. The import is idempotent per deck export, so every later
// boot is a no-op. A failure is logged and does not stop the server: the app
// still works, the queue is just empty until the import is fixed.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { importCommittedCurriculum } = await import("./lib/curriculum.js");
    const r = importCommittedCurriculum();
    if (r.missing) console.warn("[curriculum] no committed curriculum file found");
    else if (r.imported) console.log(`[curriculum] imported ${r.chunks} chunks as drafts`);
  } catch (e) {
    console.error(`[curriculum] import failed: ${e.message}`);
  }
  try {
    const { importCommittedAttitudes } = await import("./lib/attitudes.js");
    const r = importCommittedAttitudes();
    if (r.imported) console.log(`[attitudes] imported ${r.items} attitudes items as drafts`);
  } catch (e) {
    console.error(`[attitudes] import failed: ${e.message}`);
  }
  // A generation job the previous process was running died with it. Mark it
  // so the review page doesn't show it spinning forever, then pick up any
  // queued jobs.
  try {
    const { markInterrupted, kick } = await import("./lib/generate.js");
    const n = markInterrupted();
    if (n) console.warn(`[generate] marked ${n} interrupted job(s)`);
    kick();
  } catch (e) {
    console.error(`[generate] boot check failed: ${e.message}`);
  }
}
