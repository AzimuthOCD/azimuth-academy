// The deck's text export, uploaded so BTTI slides can be paraphrased.
//
// Only the 15 BTTI slides are kept (source_slides). They are never shown,
// never sent to a browser and never copied into content; the generator reads
// them server side and lib/overlap.js drops any paraphrase that copies them.
// Everything else on the deck is already in the committed curriculum.

import crypto from "node:crypto";
import { getDb, audit } from "./db.js";
import { parse, BTTI } from "./deck.js";

export const MAX_EXPORT_BYTES = 2 * 1024 * 1024;

/** Parses and stores an export. Throws a readable error if it isn't the deck. */
export function storeSourceExport(text, userId) {
  if (typeof text !== "string" || !text.trim()) throw new Error("That file is empty.");
  if (Buffer.byteLength(text) > MAX_EXPORT_BYTES) throw new Error("That file is too large to be the deck's text export.");
  let slides;
  try {
    slides = parse(text);
  } catch {
    // The parser's own message is about its internals, which means nothing
    // to a reviewer. What they need is how to get the right file.
    throw new Error("That doesn't look like the ERP Clinician Training text export. In Google Slides use File, Download, Plain text (.txt).");
  }
  const sha = crypto.createHash("sha256").update(text).digest("hex");
  const d = getDb();
  const ins = d.prepare(`INSERT INTO source_slides (slide, text, export_sha256, uploaded_by) VALUES (?,?,?,?)
    ON CONFLICT(slide) DO UPDATE SET text = excluded.text, export_sha256 = excluded.export_sha256,
      uploaded_by = excluded.uploaded_by, uploaded_at = datetime('now')`);
  d.exec("BEGIN");
  try {
    for (const s of slides) {
      if (!BTTI[s.number]) continue;
      ins.run(s.number, [...s.body, ...(s.notes.length ? ["Speaker notes:", ...s.notes] : [])].join("\n"), sha, userId ?? null);
    }
    d.exec("COMMIT");
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
  const current = d.prepare("SELECT export_sha256 FROM curriculum_sources ORDER BY id DESC LIMIT 1").get()?.export_sha256;
  const matches = !current || current === sha;
  audit(userId ? `user:${userId}` : "system", "source_uploaded", { sha: sha.slice(0, 12), slides: Object.keys(BTTI).length, matchesCurriculum: matches });
  return { stored: Object.keys(BTTI).length, sha, matchesCurriculum: matches };
}

export function sourceStatus() {
  const r = getDb().prepare("SELECT COUNT(*) AS n, MAX(uploaded_at) AS at, MAX(export_sha256) AS sha FROM source_slides").get();
  const current = getDb().prepare("SELECT export_sha256 FROM curriculum_sources ORDER BY id DESC LIMIT 1").get()?.export_sha256;
  return { slides: r.n, uploadedAt: r.at, matchesCurriculum: r.n ? !current || current === r.sha : null };
}
