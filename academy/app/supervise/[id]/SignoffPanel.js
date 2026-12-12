"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import FreeText from "../../components/FreeText.js";
import { post } from "../../learn/post.js";

const ORDER = ["colead_clearance", "final_competency", "azimuth_cosign"];
const WHAT = {
  colead_clearance: (r) => `Lets the intern co-lead ERP sessions with a supervisor. Opens once modules 1 to ${r.coleadAfter} are passed. A site supervisor gives it.`,
  final_competency: (r) => `The program supervisor's competency signoff, after all ${r.finalAfter} modules, the capstone, and a live roleplay with you.`,
  azimuth_cosign: () => "An assigned Azimuth site supervisor countersigns the final signoff before the intern carries ERP cases solo.",
};

// Signoffs: give one with an optional note, or revoke one with a reason.
// The server decides who may do what; this only shows the buttons it allows.
export default function SignoffPanel({ internId, actions, labels, signoffs, requireCosign, rules }) {
  const router = useRouter();
  const [open, setOpen] = useState(null); // {mode: "sign"|"revoke", kind, id}
  const [text, setText] = useState("");
  const [roleplay, setRoleplay] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const kinds = ORDER.filter((k) => k !== "azimuth_cosign" || requireCosign || signoffs.some((s) => s.kind === k));

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await post(`/api/supervise/${internId}`, open.mode === "sign"
        ? { action: "sign", kind: open.kind, note: text, ...(open.kind === "final_competency" ? { liveRoleplay: roleplay } : {}) }
        : { action: "revoke", signoffId: open.id, reason: text });
      setOpen(null);
      setText("");
      setRoleplay(false);
      router.refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  function form() {
    const signing = open.mode === "sign";
    // Spec: a live roleplay with the program supervisor comes before the
    // final signoff. The server refuses the signoff without this box.
    const needsRoleplay = signing && open.kind === "final_competency";
    return (
      <div className="signoff-form">
        {needsRoleplay && (
          <label className="check">
            <input type="checkbox" checked={roleplay} onChange={(e) => setRoleplay(e.target.checked)} />
            <span>I conducted the live roleplay with this intern.</span>
          </label>
        )}
        <FreeText
          label={signing ? "Note (optional)" : "Why is this being revoked?"}
          rows={3}
          maxLength={1000}
          value={text}
          onChange={setText}
          required={!signing}
        />
        {error && <p className="error-text" role="alert">{error}</p>}
        <div className="row">
          <button type="button" className="btn" disabled={busy || (!signing && text.trim().length < 10) || (needsRoleplay && !roleplay)} onClick={submit}>
            {signing ? `Sign ${labels[open.kind].toLowerCase()}` : "Revoke"}
          </button>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => { setOpen(null); setText(""); setRoleplay(false); setError(null); }}>Cancel</button>
        </div>
      </div>
    );
  }

  return (
    <div className="card">
      <h2>Signoffs</h2>
      {kinds.map((k) => {
        const rows = signoffs.filter((s) => s.kind === k);
        const a = actions[k];
        return (
          <section key={k} className="signoff">
            <h3>{labels[k]}</h3>
            <p className="small muted">{WHAT[k](rules)}</p>
            {rows.length > 0 && (
              <ul className="signoff-history">
                {rows.map((s) => (
                  <li key={s.id} className={s.active ? "" : "revoked"}>
                    <strong>{s.active ? "Signed" : "Revoked."}</strong>{s.active ? "" : " Signed"} by {s.signer} on {s.when}.
                    {s.note ? <span className="small"> Note: {s.note}</span> : null}
                    {!s.active && <span className="small"> Revoked by {s.revokedBy} on {s.revokedWhen}: {s.revokeReason}</span>}
                    {s.active && actions.revoke[k] && !(open?.mode === "revoke" && open.id === s.id) && (
                      <button type="button" className="btn-inline" onClick={() => { setOpen({ mode: "revoke", kind: k, id: s.id }); setText(""); setError(null); }}>Revoke</button>
                    )}
                    {open?.mode === "revoke" && open.id === s.id && form()}
                  </li>
                ))}
              </ul>
            )}
            {a.can ? (
              open?.mode === "sign" && open.kind === k ? form() : (
                <button type="button" className="btn" onClick={() => { setOpen({ mode: "sign", kind: k }); setText(""); setError(null); }}>Sign</button>
              )
            ) : (
              <p className="small">{a.why}</p>
            )}
          </section>
        );
      })}
    </div>
  );
}
