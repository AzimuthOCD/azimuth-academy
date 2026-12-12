import { NextResponse } from "next/server";
import { requireRole } from "../../../../lib/auth.js";
import { LearnError } from "../../../../lib/learn.js";
import { assignIntern } from "../../../../lib/supervision.js";

// Admin only (ADMIN_ONLY in proxy.js covers /api/admin). Sets an intern's
// program supervisor, site supervisors and whether an Azimuth co-sign is
// required before they carry ERP cases solo.
export async function POST(request) {
  const { user, response } = await requireRole("admin");
  if (response) return response;
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  try {
    return NextResponse.json(assignIntern(user.id, body || {}));
  } catch (e) {
    if (e instanceof LearnError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
