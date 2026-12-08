import { NextResponse } from "next/server";
import { generateState, generateCodeVerifier } from "arctic";
import { googleClient } from "../../../../lib/google.js";

// Starts Google sign-in. State and PKCE verifier ride in short-lived,
// httpOnly cookies and are checked in the callback.
export async function GET() {
  const google = googleClient();
  if (!google) return NextResponse.redirect(new URL("/login?error=google_unconfigured", process.env.APP_URL || "http://localhost:3000"));
  const state = generateState();
  const verifier = generateCodeVerifier();
  const url = google.createAuthorizationURL(state, verifier, ["openid", "email", "profile"]);
  // Ask Google to show the account chooser rather than silently reusing
  // whichever account is signed in, so a supervisor with two Google accounts
  // can pick the invited one.
  url.searchParams.set("prompt", "select_account");
  const res = NextResponse.redirect(url);
  const opts = { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 600 };
  res.cookies.set("g_state", state, opts);
  res.cookies.set("g_verifier", verifier, opts);
  return res;
}
