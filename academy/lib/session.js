import crypto from "node:crypto";

// Signed session cookie. Same design as Compass's lib/clinicians.js: the
// cookie carries the user id and a role code so proxy.js can route without a
// database, and an HMAC proves the app issued it. Unlike Compass there is no
// Edge twin of this file: Next 16's proxy runs on Node, so proxy.js imports
// verifySession() from here and there is exactly one verifier.
//
// The role code in the cookie is a CACHE for proxy.js only. lib/auth.js
// re-reads the user row and its roles on every request, so disabling a user or
// removing a role takes effect at once instead of when the cookie expires.

export const SESSION_COOKIE = "academy_session";
// Seven days. Interns open the app daily for a 15 minute review, and a magic
// link every morning would be friction that costs reviews.
export const SESSION_MAX_AGE = 60 * 60 * 24 * 7;

// Role letters, sorted, joined: "a" admin, "i" intern, "p" program
// supervisor, "s" site supervisor. "as" is admin plus site supervisor.
const LETTER = { admin: "a", intern: "i", program_supervisor: "p", site_supervisor: "s" };
export function roleCode(roles) {
  return [...new Set(roles.map((r) => LETTER[r]).filter(Boolean))].sort().join("") || "n";
}

export function signingKey() {
  const k = process.env.SESSION_SECRET;
  if (k && k.length >= 32) return k;
  if (process.env.NODE_ENV === "production") {
    throw new Error("SESSION_SECRET must be set to at least 32 characters in production");
  }
  // Development only. A fixed key means dev sessions survive a restart; it
  // cannot leak into production because the branch above throws there.
  return "academy-dev-only-session-secret-do-not-use";
}

function hmac(data, key) {
  return crypto.createHmac("sha256", key).update(data).digest("base64url");
}

// Format: <userId>.<roleCode>.<exp>.<sig>
export function issueSession(userId, roles, now = Date.now()) {
  const exp = Math.floor(now / 1000) + SESSION_MAX_AGE;
  const body = `${userId}.${roleCode(roles)}.${exp}`;
  return `${body}.${hmac(body, signingKey())}`;
}

export function verifySession(value, now = Date.now()) {
  if (!value || typeof value !== "string") return null;
  const parts = value.split(".");
  if (parts.length !== 4) return null;
  const [id, code, exp, sig] = parts;
  if (!/^\d+$/.test(id) || !/^[aipsn]{1,4}$/.test(code) || !/^\d+$/.test(exp)) return null;
  const expected = hmac(`${id}.${code}.${exp}`, signingKey());
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  if (Number(exp) < Math.floor(now / 1000)) return null;
  return { userId: Number(id), code };
}

export function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  };
}

export function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function newToken() {
  return crypto.randomBytes(32).toString("base64url");
}
