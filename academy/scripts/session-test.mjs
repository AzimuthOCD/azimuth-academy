// The signed cookie is what stops someone editing their own cookie to say
// admin, or to become another user. These checks pin that.
import { issueSession, verifySession, roleCode } from "../lib/session.js";
import { check, done } from "./_harness.mjs";

const now = Date.UTC(2026, 11, 8, 12);
const c = issueSession(7, ["site_supervisor", "admin"], now);
const v = verifySession(c, now);
check("round trip", v && v.userId === 7 && v.code === "as", JSON.stringify(v));
check("role code sorted and deduped", roleCode(["intern", "admin", "admin"]) === "ai");
check("no roles encodes as n", roleCode([]) === "n");

const [id, code, exp, sig] = c.split(".");
check("tampered user id rejected", verifySession(`8.${code}.${exp}.${sig}`, now) === null);
check("escalated role rejected", verifySession(`${id}.ai.${exp}.${sig}`, now) === null);
check("extended expiry rejected", verifySession(`${id}.${code}.${Number(exp) + 999}.${sig}`, now) === null);
check("bad signature rejected", verifySession(`${id}.${code}.${exp}.${sig.slice(0, -2)}xx`, now) === null);
check("expired rejected", verifySession(c, now + 8 * 24 * 3600 * 1000) === null);
check("garbage rejected", verifySession("not-a-cookie", now) === null && verifySession("", now) === null);
check("old three-part shape rejected", verifySession(`${id}.${exp}.${sig}`, now) === null);

// A different secret must not verify a cookie signed with the dev key.
process.env.SESSION_SECRET = "x".repeat(40);
check("cookie from another key rejected", verifySession(c, now) === null);

// Production without a secret fails closed.
delete process.env.SESSION_SECRET;
process.env.NODE_ENV = "production";
let threw = false;
try { issueSession(1, ["admin"], now); } catch { threw = true; }
check("production without SESSION_SECRET refuses to sign", threw);

done("session");
