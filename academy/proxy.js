import { NextResponse } from "next/server";
import { verifySession, SESSION_COOKIE } from "./lib/session.js";

// Request gate. Runs before every request.
//
// Next 16 renamed middleware to proxy and runs it on the Node runtime, so this
// verifies the session cookie with the SAME function the route handlers use
// (lib/session.js). Compass, on the older Edge middleware, has to keep a Web
// Crypto twin of its verifier in step by hand; the Academy has one verifier
// and nothing to keep in step.
//
// This gate is the first layer, not the only one. It keeps anonymous traffic
// off every page and non-admins off the admin surface, using the role code
// cached in the cookie. Route handlers then call requireRole(), which re-reads
// the user row from the database, and that is the check that actually decides.

// Reachable without a session. Sign-in has to be open or nobody can sign in;
// health is open for uptime monitoring and reads nothing about anyone.
const OPEN = ["/login", "/api/auth/", "/api/health", "/favicon.ico", "/icon.svg"];

// Admin surface. A DENY LIST, as in Compass: any new admin route must be added
// here by hand in the same commit that creates it.
const ADMIN_ONLY = ["/admin", "/api/admin"];

// Review queue. Same deny-list rule. Hard rule 3: only a site supervisor
// (Lukas) approves content.
const REVIEW_ONLY = ["/review", "/api/review"];

// Learner flow. Same deny-list rule. Interns only, so a supervisor's own
// answers never land in anyone's progress.
const LEARN_ONLY = ["/learn", "/daily", "/rehearse", "/api/learn", "/api/rehearse"];

// Supervisor dashboard. Same deny-list rule. Program supervisors, site
// supervisors and admin; lib/supervision.js narrows a program supervisor to
// their own interns.
const SUPERVISE_ONLY = ["/supervise", "/api/supervise"];

const under = (path, prefix) =>
  prefix.endsWith("/") ? path.startsWith(prefix) : path === prefix || path.startsWith(`${prefix}/`);

export function proxy(request) {
  const { pathname } = request.nextUrl;
  if (OPEN.some((p) => under(pathname, p))) return NextResponse.next();

  let session = null;
  try {
    session = verifySession(request.cookies.get(SESSION_COOKIE)?.value);
  } catch {
    // signingKey() throws in production when SESSION_SECRET is missing. Fail
    // closed: nobody is signed in rather than everybody.
    session = null;
  }
  const isApi = pathname.startsWith("/api/");
  if (!session) {
    if (isApi) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
    return NextResponse.redirect(new URL("/login", request.url));
  }
  if (ADMIN_ONLY.some((p) => under(pathname, p)) && !session.code.includes("a")) {
    if (isApi) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
    return NextResponse.redirect(new URL("/", request.url));
  }
  if (REVIEW_ONLY.some((p) => under(pathname, p)) && !session.code.includes("s")) {
    if (isApi) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
    return NextResponse.redirect(new URL("/", request.url));
  }
  if (LEARN_ONLY.some((p) => under(pathname, p)) && !session.code.includes("i")) {
    if (isApi) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
    return NextResponse.redirect(new URL("/", request.url));
  }
  if (SUPERVISE_ONLY.some((p) => under(pathname, p)) && !/[aps]/.test(session.code)) {
    if (isApi) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
    return NextResponse.redirect(new URL("/", request.url));
  }
  return NextResponse.next();
}

export const config = { matcher: ["/((?!_next/static|_next/image).*)"] };
