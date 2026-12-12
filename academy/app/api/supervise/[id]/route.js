import { NextResponse } from "next/server";
import { requireRole } from "../../../../lib/auth.js";
import { recordPhiBlock } from "../../../../lib/db.js";
import { LearnError } from "../../../../lib/learn.js";
import { rephraseMessage } from "../../../../lib/phi-screen.js";
import { sign, revoke } from "../../../../lib/supervision.js";

// Signoffs for one intern. Also listed in SUPERVISE_ONLY in proxy.js; the
// role check here reads the database row, and lib/supervision.js decides
// whether this person may see this intern and give this signoff.
export async function POST(request, { params }) {
  const { user, response } = await requireRole("program_supervisor", "site_supervisor", "admin");
  if (response) return response;
  const { id } = await params;
  if (!/^\d+$/.test(id)) return NextResponse.json({ error: "No such intern." }, { status: 404 });
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  try {
    if (body?.action === "sign") return NextResponse.json(sign(user, Number(id), body.kind, body.note, { liveRoleplay: body.liveRoleplay === true }));
    if (body?.action === "revoke") {
      // The signoff has to belong to the intern in the URL.
      return NextResponse.json(revoke(user, Number(body.signoffId), body.reason, Number(id)));
    }
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  } catch (e) {
    if (e instanceof LearnError) {
      if (e.phi.length) {
        recordPhiBlock(user.id, e.surface, e.phi.map((h) => h.id));
        return NextResponse.json({ error: rephraseMessage(e.phi), phi: true }, { status: 422 });
      }
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
