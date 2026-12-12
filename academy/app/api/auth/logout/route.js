import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "../../../../lib/session.js";
import { appUrl } from "../../../../lib/google.js";

export async function POST() {
  const res = NextResponse.redirect(new URL("/login", appUrl()), 303);
  res.cookies.delete(SESSION_COOKIE);
  return res;
}
