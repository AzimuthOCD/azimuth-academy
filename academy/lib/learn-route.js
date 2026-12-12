import { NextResponse } from "next/server";
import { requireRole } from "./auth.js";
import { LearnError } from "./learn.js";

// Shared shell for /api/learn/*. Interns only: the routes are also listed in
// LEARN_ONLY in proxy.js, but this check reads the role from the row, so it
// is the one that decides. No route here takes free text, only ids and an
// option index, so there is nothing for the PHI screen to read.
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
    return NextResponse.json(handler(user, body || {}));
  } catch (e) {
    if (e instanceof LearnError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
