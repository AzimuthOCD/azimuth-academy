import { NextResponse } from "next/server";
import { requireRole } from "../../../../lib/auth.js";
import { createInvite, listUsers, ROLES } from "../../../../lib/users.js";

// Admin only. Also listed in ADMIN_ONLY in proxy.js; this check is the
// one that counts, because it reads the role from the row, not the cookie.
export async function GET() {
  const { response } = await requireRole("admin");
  if (response) return response;
  return NextResponse.json({ users: listUsers() });
}

export async function POST(request) {
  const { user, response } = await requireRole("admin");
  if (response) return response;
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  if (!ROLES.includes(body?.role)) return NextResponse.json({ error: "Pick a role" }, { status: 400 });
  try {
    const invited = createInvite({ email: body.email, role: body.role, displayName: String(body.displayName || ""), createdBy: user.id });
    return NextResponse.json({ ok: true, user: { id: invited.id, email: invited.email } });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 400 });
  }
}
