"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import FreeText from "../../components/FreeText.js";

// Deck provenance. Shown in the preview, never edited here: they record what
// the slide said, and the paraphrase goes in body.
const LOCKED = new Set(["lines", "speaker_notes", "source_citations", "needs_paraphrase", "seeds", "kind", "label"]);

// Fields every type should offer even when the draft doesn't have them yet.
const ALWAYS = { chunk: { body: "" } };

function kindOf(v) {
  if (typeof v === "string") return "text";
  if (typeof v === "number") return "number";
  if (typeof v === "boolean") return "bool";
  if (Array.isArray(v) && v.every((x) => typeof x === "string")) return "lines";
  return "json";
}

function toForm(payload, type) {
  const merged = { ...(ALWAYS[type] || {}), ...payload };
  return Object.entries(merged)
    .filter(([k]) => !LOCKED.has(k))
    .map(([k, v]) => {
      const kind = kindOf(v);
      const text = kind === "lines" ? v.join("\n") : kind === "json" ? JSON.stringify(v, null, 2) : kind === "bool" ? String(v) : String(v ?? "");
      return { key: k, kind, text };
    });
}

function fromForm(fields, original) {
  const out = { ...original };
  for (const f of fields) {
    if (f.kind === "text") out[f.key] = f.text;
    else if (f.kind === "number") out[f.key] = Number(f.text);
    else if (f.kind === "bool") out[f.key] = f.text === "true";
    else if (f.kind === "lines") out[f.key] = f.text.split("\n").map((s) => s.trim()).filter(Boolean);
    else {
      try {
        out[f.key] = JSON.parse(f.text);
      } catch {
        throw new Error(`${f.key} isn't valid JSON.`);
      }
    }
  }
  return out;
}

const pretty = (k) => k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

export default function ReviewActions({ qs = "", id, status, type, payload, canApprove }) {
  const router = useRouter();
  const [mode, setMode] = useState(null); // "reject" | "retire" | "edit"
  const [note, setNote] = useState("");
  const [fields, setFields] = useState(() => toForm(payload, type));
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  async function send(action, extra = {}) {
    setMsg(null);
    setBusy(true);
    try {
      const r = await fetch(`/api/review/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, note, ...extra }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        setMsg({ kind: "error", text: j.error || "That didn't work.", reasons: j.reasons || [] });
        return;
      }
      setMode(null);
      setNote("");
      if (j.id && j.id !== id) router.push(`/review/${j.id}${qs}`);
      else router.refresh();
    } finally {
      setBusy(false);
    }
  }

  function saveEdit(e) {
    e.preventDefault();
    let next;
    try {
      next = fromForm(fields, payload);
    } catch (err) {
      setMsg({ kind: "error", text: err.message, reasons: [] });
      return;
    }
    send("edit", { payload: next });
  }

  const setField = (i, text) => setFields((fs) => fs.map((f, j) => (j === i ? { ...f, text } : f)));

  return (
    <div className="card">
      <h2>Decision</h2>
      {msg && (
        <div className={`alert ${msg.kind === "ok" ? "alert-ok" : "alert-error"}`} role="status">
          {msg.text}
          {msg.reasons?.length ? <ul>{msg.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul> : null}
        </div>
      )}

      {status === "retired" ? <p className="muted">Retired. Kept so past attempts still point at what the intern saw.</p> : null}

      {!mode && status !== "retired" && (
        <div className="actions">
          {status === "draft" && (
            <button className="btn" disabled={busy || !canApprove} onClick={() => send("approve")}
              title={canApprove ? "" : "Fix what's listed above first"}>Approve</button>
          )}
          <button className="btn btn-secondary" disabled={busy} onClick={() => setMode("edit")}>
            {status === "approved" ? "Revise (makes a new draft)" : "Edit"}
          </button>
          {status === "draft" && <button className="btn btn-secondary" disabled={busy} onClick={() => setMode("reject")}>Reject</button>}
          {status === "approved" && <button className="btn btn-secondary" disabled={busy} onClick={() => setMode("retire")}>Retire</button>}
        </div>
      )}

      {(mode === "reject" || mode === "retire") && (
        <form onSubmit={(e) => { e.preventDefault(); send(mode); }}>
          <FreeText label={mode === "reject" ? "What's wrong with it? (the next draft uses this)" : "Why retire it?"} value={note} onChange={setNote} rows={3} required />
          <div className="actions">
            <button className="btn" type="submit" disabled={busy || !note.trim()}>{mode === "reject" ? "Reject" : "Retire"}</button>
            <button className="btn btn-secondary" type="button" onClick={() => setMode(null)}>Cancel</button>
          </div>
        </form>
      )}

      {mode === "edit" && (
        <form onSubmit={saveEdit}>
          {status === "approved" && <p className="small muted">Interns keep seeing the approved version until you approve this revision.</p>}
          {fields.map((f, i) =>
            f.kind === "bool" ? (
              <div className="field" key={f.key}>
                <label htmlFor={`f-${f.key}`}>{pretty(f.key)}</label>
                <select id={`f-${f.key}`} value={f.text} onChange={(e) => setField(i, e.target.value)}>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </select>
              </div>
            ) : f.kind === "number" ? (
              <div className="field" key={f.key}>
                <label htmlFor={`f-${f.key}`}>{pretty(f.key)}{f.key === "answer" ? " (0 is the first option)" : ""}</label>
                <input id={`f-${f.key}`} type="number" value={f.text} onChange={(e) => setField(i, e.target.value)} />
              </div>
            ) : (
              <FreeText
                key={f.key}
                label={`${pretty(f.key)}${f.kind === "lines" ? " (one per line)" : f.kind === "json" ? " (JSON)" : ""}`}
                value={f.text}
                onChange={(v) => setField(i, v)}
                rows={f.kind === "json" ? 12 : Math.min(14, Math.max(3, Math.ceil(f.text.length / 70) + 1))}
                maxLength={20000}
              />
            )
          )}
          <div className="actions">
            <button className="btn" type="submit" disabled={busy}>{busy ? "Saving..." : "Save"}</button>
            <button className="btn btn-secondary" type="button" onClick={() => { setMode(null); setFields(toForm(payload, type)); }}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}
