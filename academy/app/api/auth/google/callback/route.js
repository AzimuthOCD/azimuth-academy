import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { decodeIdToken } from "arctic";
import { googleClient, appUrl } from "../../../../../lib/google.js";
import { resolveGoogleSignIn, rolesFor } from "../../../../../lib/users.js";
import { issueSession, SESSION_COOKIE, cookieOptions } from "../../../../../lib/session.js";

function fail(reason) {
  return NextResponse.redirect(new URL(`/login?error=${reason}`, appUrl()));
}

export async function GET(request) {
  const google = googleClient();
  if (!google) return fail("google_unconfigured");
  const params = new URL(request.url).searchParams;
  const code = params.get("code");
  const state = params.get("state");
  const jar = await cookies();
  const savedState = jar.get("g_state")?.value;
  const verifier = jar.get("g_verifier")?.value;
  if (!code || !state || !savedState || !verifier || state !== savedState) return fail("state");

  let claims;
  try {
    const tokens = await google.validateAuthorizationCode(code, verifier);
    // The ID token came straight from Google's token endpoint over TLS in
    // exchange for our client secret, so decoding without re-verifying the
    // signature is sound here. It would NOT be for a token the browser handed
    // us.
    claims = decodeIdToken(tokens.idToken());
  } catch {
    return fail("google");
  }

  const result = resolveGoogleSignIn(claims);
  if (!result.ok) return fail(result.reason);

  const res = NextResponse.redirect(new URL("/", appUrl()));
  res.cookies.set(SESSION_COOKIE, issueSession(result.user.id, rolesFor(result.user.id)), cookieOptions());
  res.cookies.delete("g_state");
  res.cookies.delete("g_verifier");
  return res;
}
