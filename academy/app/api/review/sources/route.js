import { NextResponse } from "next/server";
import { requireRole } from "../../../../lib/auth.js";
import { storeSourceExport, MAX_EXPORT_BYTES } from "../../../../lib/sources.js";

// Upload of the deck's Drive text export, so the generator can paraphrase the
// BTTI slides. Site supervisors only. The file is parsed and only the BTTI
// slides are kept, server side; see lib/sources.js.
export async function POST(request) {
  const { user, response } = await requireRole("site_supervisor");
  if (response) return response;
  let file;
  try {
    file = (await request.formData()).get("file");
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  if (!file || typeof file.text !== "function") return NextResponse.json({ error: "Choose the .txt export first." }, { status: 400 });
  if (file.size > MAX_EXPORT_BYTES) return NextResponse.json({ error: "That file is too large to be the deck's text export." }, { status: 400 });
  try {
    const r = storeSourceExport(await file.text(), user.id);
    return NextResponse.json({ ok: true, ...r, sha: r.sha.slice(0, 12) });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 400 });
  }
}
