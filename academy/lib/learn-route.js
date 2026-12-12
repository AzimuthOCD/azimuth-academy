import { NextResponse } from "next/server";
import { requireRole } from "./auth.js";
import { LearnError } from "./learn.js";
import { recordPhiBlock } from "./db.js";
import { rephraseMessage } from "./phi-screen.js";

// Shared shell for /api/learn/*. Interns only: the routes are also listed in
// LEARN_ONLY in proxy.js, but this check reads the role from the row, so it
// is the one that decides. Free text (explain why, worked steps) is screened
// in lib/learn.js before it is stored or graded; a block comes back here as
// a LearnError carrying the rule ids, which are all that gets recorded.
export async function learnRoute(request, handler) {
  const { user, response } = await requireRole("intern");
  if (response) return response;
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  try {
    return NextResponse.json(await handler(user, body || {}));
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
