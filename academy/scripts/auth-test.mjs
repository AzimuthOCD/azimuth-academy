// The sign-in rules from lib/users.js, against a throwaway database.
// "Uninvited outside accounts can't sign in" is the property that matters
// most, and it is checked from several directions.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { check, done } from "./_harness.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "academy-auth-"));
process.env.DB_PATH = path.join(dir, "test.sqlite");
process.env.GOOGLE_WORKSPACE_DOMAINS = "azimuthocd.com";
process.env.BOOTSTRAP_ADMIN_EMAIL = "owner@azimuthocd.com";

const U = await import("../lib/users.js");
const { getDb } = await import("../lib/db.js");

const g = (email, extra = {}) => U.resolveGoogleSignIn({ email, email_verified: true, name: "Test Person", ...extra });

// Outside, uninvited: refused, and no row is created.
let r = g("someone@gmail.com");
check("uninvited outside Google account refused", !r.ok && r.reason === "not_invited");
check("refusal creates no user row", U.userByEmail("someone@gmail.com") === null);

// Our domain in the email but no verified hd claim (a personal Google account
// using our address as a login, or a spoof): refused.
r = g("fake@azimuthocd.com");
check("domain email without hd claim refused", !r.ok && r.reason === "not_invited");

// Unverified email: refused.
r = U.resolveGoogleSignIn({ email: "x@azimuthocd.com", email_verified: false, hd: "azimuthocd.com" });
check("unverified email refused", !r.ok && r.reason === "unverified");

// Workspace member: allowed, created with NO roles.
r = g("staff@azimuthocd.com", { hd: "azimuthocd.com" });
check("workspace member signs in", r.ok);
check("workspace member gets no roles automatically", r.ok && U.rolesFor(r.user.id).length === 0);

// Another Workspace's hd is not ours.
r = g("x@otherpractice.com", { hd: "otherpractice.com" });
check("other workspace refused", !r.ok);

// Bootstrap admin.
r = g("owner@azimuthocd.com", { hd: "azimuthocd.com" });
check("bootstrap admin gets admin and site supervisor", r.ok && ["admin", "site_supervisor"].every((x) => U.rolesFor(r.user.id).includes(x)));
const adminId = r.user.id;

// Invite an outside program supervisor, then they can sign in with Google.
const sup = U.createInvite({ email: "Prof.Supervisor@University.edu", role: "program_supervisor", createdBy: adminId });
check("invite lowercases email", sup.email === "prof.supervisor@university.edu");
check("invited user starts invited", sup.status === "invited");
r = g("prof.supervisor@university.edu");
check("invited outside account signs in with Google", r.ok && r.user.status === "active");
check("invited role is granted", U.rolesFor(sup.id).includes("program_supervisor"));

// Intern invite creates the intern profile row with co-sign on by default.
const intern = U.createInvite({ email: "intern@school.edu", role: "intern", createdBy: adminId });
const prof = getDb().prepare("SELECT * FROM interns WHERE user_id = ?").get(intern.id);
check("intern profile created", Boolean(prof));
check("Azimuth co-sign required by default", prof && prof.require_azimuth_cosign === 1);

// Magic links.
const issued = U.issueMagicToken("intern@school.edu");
check("magic token issued for invited user", Boolean(issued?.token));
check("token stored hashed, never in the clear", getDb().prepare("SELECT COUNT(*) n FROM login_tokens WHERE token_hash = ?").get(issued.token).n === 0);
r = U.consumeMagicToken(issued.token);
check("magic token signs in", r.ok && r.user.id === intern.id);
r = U.consumeMagicToken(issued.token);
check("magic token is single use", !r.ok);
check("no token for uninvited email", U.issueMagicToken("stranger@gmail.com") === null);

const late = U.issueMagicToken("intern@school.edu");
r = U.consumeMagicToken(late.token, new Date(Date.now() + 16 * 60 * 1000));
check("expired magic token refused", !r.ok && r.reason === "expired");

// Rate limit: five per hour (two already used above).
let n = 0;
for (let i = 0; i < 10; i++) if (U.issueMagicToken("intern@school.edu")) n++;
check("magic links rate limited to five per hour", n === 3, `issued ${n} more`);

// Disabled users are refused by every path.
getDb().prepare("UPDATE users SET status = 'disabled' WHERE id = ?").run(sup.id);
check("disabled user refused on Google", !g("prof.supervisor@university.edu").ok);
check("disabled user gets no magic link", U.issueMagicToken("prof.supervisor@university.edu") === null);
let threw = false;
try { U.createInvite({ email: "prof.supervisor@university.edu", role: "intern", createdBy: adminId }); } catch { threw = true; }
check("re-inviting a disabled user is refused", threw);

// An owner who was pre-invited as admin still gets site supervisor topped up.
process.env.BOOTSTRAP_ADMIN_EMAIL = "second.owner@azimuthocd.com";
const pre = U.createInvite({ email: "second.owner@azimuthocd.com", role: "admin", createdBy: adminId });
const t = U.issueMagicToken("second.owner@azimuthocd.com");
U.consumeMagicToken(t.token);
check("pre-invited bootstrap admin is topped up to site supervisor", U.rolesFor(pre.id).includes("site_supervisor"));

// Every sign-in and invite is audited.
const actions = getDb().prepare("SELECT action FROM audit_log").all().map((x) => x.action);
check("logins audited", actions.includes("login"));
check("invites audited", actions.includes("invite_created"));
check("bootstrap audited", actions.includes("bootstrap_admin"));

fs.rmSync(dir, { recursive: true, force: true });
done("auth");
