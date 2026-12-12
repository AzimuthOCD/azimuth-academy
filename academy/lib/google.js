import { Google } from "arctic";

// Google OAuth client. The redirect URI must match the OAuth client's
// configured URI exactly, so it is built from APP_URL rather than from the
// request's Host header, which a proxy can rewrite.
export function appUrl() {
  const u = process.env.APP_URL || "http://localhost:3000";
  return u.replace(/\/+$/, "");
}

export function googleClient() {
  const id = process.env.GOOGLE_CLIENT_ID;
  const secret = process.env.GOOGLE_CLIENT_SECRET;
  if (!id || !secret) return null;
  return new Google(id, secret, `${appUrl()}/api/auth/google/callback`);
}
