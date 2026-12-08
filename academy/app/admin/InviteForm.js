"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ROLE_OPTIONS } from "../../lib/copy.js";

export default function InviteForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState("intern");
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  async function invite(e) {
    e.preventDefault();
    setMsg(null);
    setBusy(true);
    try {
      const r = await fetch("/api/admin/invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, role, displayName: name }),
      });
      const j = await r.json();
      if (!r.ok) {
        setMsg({ kind: "error", text: j.error || "Couldn't create the invite." });
        return;
      }
      setMsg({ kind: "ok", text: `Invited ${j.user.email}. They can now sign in with Google or an email link.` });
      setEmail("");
      setName("");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={invite}>
      {msg && <div className={`alert ${msg.kind === "ok" ? "alert-ok" : "alert-error"}`} role="status">{msg.text}</div>}
      <div className="field">
        <label htmlFor="inv-email">Email</label>
        <input id="inv-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="inv-name">Name (optional)</label>
        {/* A staff or trainee name for the roster. Not case content, so it is
            exempt from the FreeText rule; see scripts/freetext-test.mjs. */}
        <input id="inv-name" type="text" data-phi-exempt="staff or trainee name for the roster" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="inv-role">Role</label>
        <select id="inv-role" value={role} onChange={(e) => setRole(e.target.value)}>
          {ROLE_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>
      <button className="btn" type="submit" disabled={busy}>{busy ? "Sending..." : "Send invite"}</button>
    </form>
  );
}
