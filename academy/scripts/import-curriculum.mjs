// Usage: node scripts/import-curriculum.mjs [path/to/curriculum.json]
// The import itself lives in lib/curriculum.js, which the server also runs at
// boot. This wrapper is for loading a specific file by hand.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { importCurriculum } from "../lib/curriculum.js";

export { importCurriculum };

const here = path.dirname(fileURLToPath(import.meta.url));

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const file = process.argv[2] || path.join(here, "..", "content", "curriculum", "curriculum.json");
  const r = importCurriculum(JSON.parse(fs.readFileSync(file, "utf8")));
  console.log(r.imported ? `imported ${r.chunks} chunks as drafts (source ${r.sourceId})` : `already imported (source ${r.sourceId}); nothing to do`);
}
