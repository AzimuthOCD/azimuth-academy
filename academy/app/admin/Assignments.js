"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { post } from "../learn/post.js";

// Per intern: their program supervisor (who signs final competency and is
// the only outside person who can see them), their site supervisors (either
// can co-sign), and whether a co-sign is required (spec: default on).
export default function Assignments({ interns, programSupervisors, siteSupervisors }) {
  if (!interns.length) return <p className="muted small">No interns yet. Invite one above.</p>;
  return interns.map((i) => <Row key={i.id} intern={i} programSupervisors={programSupervisors} siteSupervisors={siteSupervisors} />);
}

function Row({ intern, programSupervisors, siteSupervisors }) {
  const router = useRouter();
  const [ps, setPs] = useState(intern.programSupervisorId ?? "");
  const [sites, setSites] = useState(intern.siteSupervisorIds);
  const [cosign, setCosign] = useState(intern.requireCosign);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      await post("/api/admin/interns", { internId: intern.id, programSupervisorId: ps === "" ? null : Number(ps), siteSupervisorIds: sites, requireCosign: cosign });
      setMsg({ kind: "ok", text: "Saved." });
      router.refresh();
    } catch (e) {
      setMsg({ kind: "error", text: e.message });
    } finally {
      setBusy(false);
    }
  }

  const toggle = (id) => setSites((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  return (
    <fieldset className="assignment">
      <legend>{intern.name}</legend>
      <label className="field">
        Program supervisor
        <select value={ps} onChange={(e) => setPs(e.target.value)}>
          <option value="">Not assigned</option>
          {programSupervisors.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <p className="small">Site supervisors</p>
      {siteSupervisors.length === 0 && <p className="small muted">No site supervisors yet.</p>}
      {siteSupervisors.map((s) => (
        <label key={s.id} className="option">
          <input type="checkbox" checked={sites.includes(s.id)} onChange={() => toggle(s.id)} />
          <span>{s.name}</span>
        </label>
      ))}
      <label className="option">
        <input type="checkbox" checked={cosign} onChange={(e) => setCosign(e.target.checked)} />
        <span>Require an Azimuth co-sign before solo ERP cases</span>
      </label>
      <div className="row">
        <button type="button" className="btn" disabled={busy} onClick={save}>Save</button>
        {msg && <p className={`small ${msg.kind === "error" ? "error-text" : ""}`} role="status">{msg.text}</p>}
      </div>
    </fieldset>
  );
}
