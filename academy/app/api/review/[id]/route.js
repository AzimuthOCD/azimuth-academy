import { NextResponse } from "next/server";
import { requireRole } from "../../../../lib/auth.js";
import { approve, reject, retire, edit, ReviewError } from "../../../../lib/content.js";
import { rephraseMessage } from "../../../../lib/phi-screen.js";
import { recordPhiBlock } from "../../../../lib/db.js";

// Review actions. Site supervisors only: hard rule 3 says Lukas approves all
// content, and the site supervisor role is how the app knows who that is.
// Also listed in REVIEW_ONLY in proxy.js; this check is the one that counts,
// because it reads the role from the row.
export async function POST(request, { params }) {
  const { user, response } = await requireRole("site_supervisor");
  if (response) return response;
  const { id } = await params;
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  try {
    switch (body?.action) {
      case "approve":
        return NextResponse.json({ ok: true, id: approve(id, user.id, body.note).id });
      case "reject":
        return NextResponse.json({ ok: true, id: reject(id, user.id, body.note).id });
      case "retire":
        return NextResponse.json({ ok: true, id: retire(id, user.id, body.note).id });
      case "edit":
        return NextResponse.json({ ok: true, id: edit(id, user.id, body.payload) });
      default:
        return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    }
  } catch (e) {
    if (e instanceof ReviewError) {
      if (e.phi.length) {
        // Same rule as intern text: a blocked edit is not stored, and the
        // record keeps rule ids only.
        recordPhiBlock(user.id, "review_edit", e.phi.map((h) => h.id));
        return NextResponse.json({ error: rephraseMessage(e.phi), fields: e.phi.map((h) => h.where) }, { status: e.status });
      }
      return NextResponse.json({ error: e.message, reasons: e.reasons }, { status: e.status });
    }
    console.error(`[review] ${body?.action} #${id} failed: ${e.message}`);
    return NextResponse.json({ error: "Something went wrong. Nothing was changed." }, { status: 500 });
  }
}
