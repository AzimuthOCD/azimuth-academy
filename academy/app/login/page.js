"use client";

import { useState, use } from "react";

const ERRORS = {
  not_invited: "That Google account hasn't been invited. Ask your Azimuth contact for an invite, then sign in with the invited email.",
  disabled: "This account has been turned off. Contact an Azimuth admin.",
  unverified: "Google didn't confirm that email address. Try another account or use an email link.",
  expired: "That sign-in link has expired. Request a new one below.",
  invalid: "That sign-in link has already been used or isn't valid. Request a new one below.",
  state: "Sign-in didn't complete. Please try again.",
  google: "Google sign-in didn't complete. Please try again.",
  google_unconfigured: "Google sign-in isn't set up on this server yet. Use an email link instead.",
};

export default function Login({ searchParams }) {
  const params = use(searchParams);
  const error = ERRORS[params?.error] || null;
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState("");
  const [busy, setBusy] = useState(false);

  async function requestLink(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await fetch("/api/auth/magic", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const j = await r.json();
      setSent(j.message || "Check your email.");
    } catch {
      setSent("Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main>
      <div className="card">
        <h1>Sign in</h1>
        <p className="muted">Azimuth staff sign in with their Workspace Google account. Invited program supervisors and interns can use Google or an email link.</p>
        {error && <div className="alert alert-error" role="alert">{error}</div>}
        <a className="btn" href="/api/auth/google">Continue with Google</a>
        <div className="divider">or</div>
        {sent ? (
          <div className="alert alert-ok" role="status">{sent}</div>
        ) : (
          <form onSubmit={requestLink}>
            <div className="field">
              <label htmlFor="email">Email</label>
              <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <button className="btn btn-secondary" type="submit" disabled={busy}>{busy ? "Sending..." : "Email me a sign-in link"}</button>
          </form>
        )}
      </div>
    </main>
  );
}
