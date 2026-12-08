import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { SESSION_COOKIE, verifySession } from "./session.js";
import { userById, rolesFor } from "./users.js";

// Request-time identity. Server only.
//
// The cookie proves who signed in; the ROW decides what they may do now. A
// disabled user or a removed role is enforced on the next request, not when
// the cookie runs out.
export async function currentUser() {
  const jar = await cookies();
  const s = verifySession(jar.get(SESSION_COOKIE)?.value);
  if (!s) return null;
  const user = userById(s.userId);
  if (!user || user.status === "disabled") return null;
  return { ...user, roles: rolesFor(user.id) };
}

export function hasRole(user, ...roles) {
  return Boolean(user && roles.some((r) => user.roles.includes(r)));
}

/**
 * For route handlers. Returns { user } or { response } to return as is.
 *   const { user, response } = await requireRole("admin");
 *   if (response) return response;
 */
export async function requireRole(...roles) {
  const user = await currentUser();
  if (!user) return { response: NextResponse.json({ error: "Sign in required" }, { status: 401 }) };
  if (roles.length && !hasRole(user, ...roles)) {
    return { response: NextResponse.json({ error: "Not allowed" }, { status: 403 }) };
  }
  return { user };
}
