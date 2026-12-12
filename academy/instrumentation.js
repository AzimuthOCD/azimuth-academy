// Runs once when the server starts.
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
}
