import { getDb, audit } from "./db.js";
import { hashToken, newToken } from "./session.js";

// Who may sign in, and as what. No next/* imports, so scripts/auth-test.mjs
// can exercise every rule here against a throwaway database.
//
// THE SIGN-IN RULE, in one place:
//   1. A disabled user never signs in, by any method.
//   2. An account whose Google Workspace domain is ours (the verified `hd`
//      claim, never just the email suffix) may sign in with Google. If there is
//      no row yet, one is created with NO roles; it sees a waiting page until an
//      admin assigns a role. Domain membership proves employment, not which
//      role someone has.
//   3. Everyone else needs a row, which only an admin invite creates. That is
//      what "uninvited outside accounts can't sign in" means in code: there is
//      no path that creates a row for an outside email except createInvite().
//   4. BOOTSTRAP_ADMIN_EMAIL, if set, is made admin plus site supervisor on
//      first sign-in, so the first admin does not need an admin to invite them.

export const ROLES = ["intern", "program_supervisor", "site_supervisor", "admin"];

export function workspaceDomains() {
  return (process.env.GOOGLE_WORKSPACE_DOMAINS || "azimuthocd.com")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

const norm = (email) => String(email || "").trim().toLowerCase();

export function userByEmail(email) {
  return getDb().prepare("SELECT * FROM users WHERE email = ?").get(norm(email)) || null;
}

export function userById(id) {
  return getDb().prepare("SELECT * FROM users WHERE id = ?").get(id) || null;
}

export function rolesFor(userId) {
  return getDb()
    .prepare("SELECT role FROM user_roles WHERE user_id = ? ORDER BY role")
    .all(userId)
    .map((r) => r.role);
}

function grantRole(userId, role, grantedBy) {
  if (!ROLES.includes(role)) throw new Error(`unknown role ${role}`);
  getDb()
    .prepare("INSERT OR IGNORE INTO user_roles (user_id, role, granted_by) VALUES (?,?,?)")
    .run(userId, role, grantedBy ?? null);
}

function ensureInternRow(userId) {
  getDb().prepare("INSERT OR IGNORE INTO interns (user_id) VALUES (?)").run(userId);
}

function markLogin(userId) {
  getDb()
    .prepare("UPDATE users SET status = 'active', last_login_at = datetime('now') WHERE id = ? AND status != 'disabled'")
    .run(userId);
}

function maybeBootstrap(user) {
  const boot = norm(process.env.BOOTSTRAP_ADMIN_EMAIL);
  if (!boot || user.email !== boot) return;
  // Top up rather than skip when already admin: an owner pre-invited as admin
  // should still end up as site supervisor too.
  const had = rolesFor(user.id);
  const missing = ["admin", "site_supervisor"].filter((r) => !had.includes(r));
  if (!missing.length) return;
  for (const r of missing) grantRole(user.id, r, null);
  audit("system", "bootstrap_admin", { userId: user.id, granted: missing });
}

/**
 * Decide a Google sign-in from verified ID token claims.
 * @returns {{ ok: true, user: object } | { ok: false, reason: string }}
 */
export function resolveGoogleSignIn(claims) {
  const email = norm(claims?.email);
  if (!email || claims?.email_verified !== true) return { ok: false, reason: "unverified" };
  const hd = String(claims?.hd || "").toLowerCase();
  const inWorkspace = hd && workspaceDomains().includes(hd);
  const boot = norm(process.env.BOOTSTRAP_ADMIN_EMAIL);

  let user = userByEmail(email);
  if (!user) {
    if (!inWorkspace && email !== boot) return { ok: false, reason: "not_invited" };
    const name = String(claims?.name || "").slice(0, 120);
    getDb()
      .prepare("INSERT INTO users (email, display_name, status) VALUES (?,?, 'active')")
      .run(email, name);
    user = userByEmail(email);
    audit("system", "workspace_user_created", { userId: user.id, hd });
  }
  if (user.status === "disabled") return { ok: false, reason: "disabled" };
  if (!user.display_name && claims?.name) {
    getDb().prepare("UPDATE users SET display_name = ? WHERE id = ?").run(String(claims.name).slice(0, 120), user.id);
  }
  maybeBootstrap(user);
  markLogin(user.id);
  audit(`user:${user.id}`, "login", { method: "google" });
  return { ok: true, user: userById(user.id) };
}

/** Admin creates an invite for any email. Idempotent per email and role. */
export function createInvite({ email, role, displayName = "", createdBy }) {
  const e = norm(email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new Error("invalid email");
  if (!ROLES.includes(role)) throw new Error("invalid role");
  const d = getDb();
  let user = userByEmail(e);
  if (!user) {
    d.prepare("INSERT INTO users (email, display_name, status) VALUES (?,?, 'invited')").run(e, displayName.slice(0, 120));
    user = userByEmail(e);
  }
  if (user.status === "disabled") throw new Error("user is disabled; re-enable before inviting");
  grantRole(user.id, role, createdBy);
  if (role === "intern") ensureInternRow(user.id);
  d.prepare("INSERT INTO invites (email, role, user_id, created_by) VALUES (?,?,?,?)").run(e, role, user.id, createdBy ?? null);
  audit(createdBy ? `user:${createdBy}` : "system", "invite_created", { userId: user.id, role });
  return userById(user.id);
}

const MAGIC_TTL_MIN = 15;
const MAGIC_PER_HOUR = 5;

/**
 * Issue a magic link token for an existing, non-disabled user. Returns null
 * for anyone else, and the caller must respond identically either way so the
 * endpoint does not reveal who is invited.
 */
export function issueMagicToken(email, now = new Date()) {
  const user = userByEmail(email);
  if (!user || user.status === "disabled") return null;
  const d = getDb();
  const recent = d
    .prepare("SELECT COUNT(*) AS n FROM login_tokens WHERE user_id = ? AND created_at > datetime(?, '-1 hour')")
    .get(user.id, now.toISOString().slice(0, 19).replace("T", " ")).n;
  if (recent >= MAGIC_PER_HOUR) return null;
  const token = newToken();
  const expires = new Date(now.getTime() + MAGIC_TTL_MIN * 60 * 1000).toISOString();
  d.prepare("INSERT INTO login_tokens (user_id, token_hash, expires_at) VALUES (?,?,?)").run(user.id, hashToken(token), expires);
  return { token, user };
}

/** Consume a magic link. Single use; expired, used or unknown tokens fail. */
export function consumeMagicToken(token, now = new Date()) {
  if (!token || typeof token !== "string") return { ok: false, reason: "invalid" };
  const d = getDb();
  const row = d.prepare("SELECT * FROM login_tokens WHERE token_hash = ?").get(hashToken(token));
  if (!row || row.used_at) return { ok: false, reason: "invalid" };
  if (new Date(row.expires_at) < now) return { ok: false, reason: "expired" };
  // Mark used BEFORE anything else, and only if still unused, so two
  // concurrent clicks cannot both sign in.
  const claimed = d.prepare("UPDATE login_tokens SET used_at = datetime('now') WHERE id = ? AND used_at IS NULL").run(row.id);
  if (claimed.changes !== 1) return { ok: false, reason: "invalid" };
  const user = userById(row.user_id);
  if (!user || user.status === "disabled") return { ok: false, reason: "disabled" };
  maybeBootstrap(user);
  markLogin(user.id);
  audit(`user:${user.id}`, "login", { method: "magic_link" });
  return { ok: true, user: userById(user.id) };
}

export function listUsers() {
  const d = getDb();
  return d
    .prepare("SELECT id, email, display_name, status, last_login_at FROM users ORDER BY email")
    .all()
    .map((u) => ({ ...u, roles: rolesFor(u.id) }));
}
