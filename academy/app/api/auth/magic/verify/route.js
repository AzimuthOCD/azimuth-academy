import { NextResponse } from "next/server";
import { consumeMagicToken, rolesFor } from "../../../../../lib/users.js";
import { issueSession, SESSION_COOKIE, cookieOptions } from "../../../../../lib/session.js";
import { appUrl } from "../../../../../lib/google.js";

export async function GET(request) {
  const token = new URL(request.url).searchParams.get("token");
  const result = consumeMagicToken(token);
  if (!result.ok) return NextResponse.redirect(new URL(`/login?error=${result.reason}`, appUrl()));
  const res = NextResponse.redirect(new URL("/", appUrl()));
  res.cookies.set(SESSION_COOKIE, issueSession(result.user.id, rolesFor(result.user.id)), cookieOptions());
  return res;
}
