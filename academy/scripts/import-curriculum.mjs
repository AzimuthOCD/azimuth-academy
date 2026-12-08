// Loads content/curriculum/curriculum.json into the database as DRAFTS.
// Nothing here is visible to an intern until Lukas approves it in the review
// queue (hard rule 3).
//
// Idempotent per deck export: the export's sha256 is recorded, and importing
// the same export twice does nothing. A new export (the deck was edited)
// imports as new drafts alongside the old rows; review decides which survive.
//
// Usage: node scripts/import-curriculum.mjs [path/to/curriculum.json]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getDb, audit } from "../lib/db.js";
import { checkFramingDeep } from "../lib/habituation-guard.js";

const here = path.dirname(fileURLToPath(import.meta.url));

export function importCurriculum(curriculum) {
  // Hard rule 2 at the door: a curriculum that trips the guard does not load.
  const framing = checkFramingDeep(curriculum.modules);
  if (!framing.ok) {
    throw new Error(`curriculum fails the framing guard: ${framing.hits.map((h) => `${h.where} ${h.id}`).join("; ")}`);
  }
  const d = getDb();
  const sha = curriculum.source.export_sha256;
  const seen = d.prepare("SELECT id FROM curriculum_sources WHERE export_sha256 = ?").get(sha);
  if (seen) return { imported: false, sourceId: seen.id, chunks: 0 };

  d.exec("BEGIN");
  try {
    const sourceId = d
      .prepare("INSERT INTO curriculum_sources (drive_file_id, raw_json, export_sha256) VALUES (?,?,?)")
      .run(curriculum.source.drive_file_id, JSON.stringify(curriculum), sha).lastInsertRowid;
    const moduleId = d.prepare("SELECT id FROM modules WHERE number = ?");
    const setObjectives = d.prepare("UPDATE modules SET objectives_json = ? WHERE number = ?");
    const insChunk = d.prepare(`INSERT INTO content
      (type, module_id, ord, status, slide_refs, citation, btti_derived, payload_json, generated_by)
      VALUES ('chunk', ?, ?, 'draft', ?, ?, ?, ?, ?)`);
    let chunks = 0;
    for (const m of curriculum.modules) {
      const mid = moduleId.get(m.number)?.id;
      if (!mid) throw new Error(`no module ${m.number}`);
      setObjectives.run(JSON.stringify(m.objectives || []), m.number);
      m.chunks.forEach((c, i) => {
        const payload = {
          title: c.title, label: c.label, kind: c.kind, seeds: c.seeds,
          lines: c.lines, speaker_notes: c.speaker_notes,
          needs_paraphrase: c.needs_paraphrase, source_citations: c.source_citations,
        };
        insChunk.run(mid, i, String(c.slide), c.citation, c.btti_derived ? 1 : 0, JSON.stringify(payload), `ingest:${sha.slice(0, 12)}`);
        chunks++;
      });
    }
    d.exec("COMMIT");
    audit("system", "curriculum_imported", { sourceId: Number(sourceId), chunks, sha: sha.slice(0, 12) });
    return { imported: true, sourceId: Number(sourceId), chunks };
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const file = process.argv[2] || path.join(here, "..", "content", "curriculum", "curriculum.json");
  const r = importCurriculum(JSON.parse(fs.readFileSync(file, "utf8")));
  console.log(r.imported ? `imported ${r.chunks} chunks as drafts (source ${r.sourceId})` : `already imported (source ${r.sourceId}); nothing to do`);
}
