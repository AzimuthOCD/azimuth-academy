"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import FreeText from "../../components/FreeText.js";
import SyntheticNotice from "../../components/SyntheticNotice.js";
import { post } from "../post.js";

const STATE = { locked: "Opens after the stage before it", open: "Ready", in_progress: "In progress", passed: "Passed" };

export default function Capstone({ view }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const c = view.capstone;

  async function act(body, after) {
    setBusy(true);
    setError(null);
    try {
      after(await post("/api/learn/capstone", body));
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  if (!c) {
    return (
      <div className="card">
        <SyntheticNotice id="capstone-notice" />
        <p>You&apos;ll get one synthetic client and keep them for every stage. Plan on several sittings; each session saves as you go.</p>
        {error && <p className="error-text" role="alert">{error}</p>}
        <p><button type="button" className="btn" disabled={busy} onClick={() => act({ action: "start" }, () => { router.refresh(); setBusy(false); })}>Start the capstone</button></p>
      </div>
    );
  }

  const openStage = (key) => act({ action: "stage", stage: key }, (r) => router.push(`/rehearse/${r.id}`));

  return (
    <>
      <SyntheticNotice id="capstone-notice" />
      {c.status === "passed" && (
        <div className="card">
          <h2>Capstone passed</h2>
          <p>Next, your program supervisor runs a live roleplay with you, then gives their final signoff.</p>
        </div>
      )}
      <div className="card">
        <p className="eyebrow">Your client</p>
        <p>{c.presenting}</p>
        {c.profile && (
          <details>
            <summary>The full case</summary>
            <p className="small">Obsessions: {c.profile.obsessions.join("; ")}</p>
            <p className="small">Overt rituals: {c.profile.overt_rituals.join("; ") || "none"}. Covert rituals: {c.profile.covert_rituals.join("; ") || "none"}.</p>
            <p className="small">Avoidance: {c.profile.avoidance.join("; ") || "none"}. Accommodation: {c.profile.accommodation || "none"}</p>
          </details>
        )}
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
      <ol className="capstone-stages">
        {c.stages.map((st, i) => (
          <li key={st.key} className={`card${st.state === "locked" ? " dim" : ""}`}>
            <h2>{i + 1}. {st.label} <span className={`chip ${st.state === "passed" ? "chip-on" : ""}`}>{STATE[st.state]}</span></h2>
            <p className="small muted">{st.what}</p>
            {st.kind === "session" ? (
              <>
                {st.sessions.length > 0 && (
                  <ul className="small">
                    {st.sessions.map((s) => (
                      <li key={s.id}>
                        <Link href={`/rehearse/${s.id}`}>Session</Link>:{" "}
                        {s.mean != null ? `${s.mean.toFixed(1)} of 4, ${s.passed ? "passed" : "not passed"}` : s.status === "ended" ? "ended without a score" : "in progress"}
                      </li>
                    ))}
                  </ul>
                )}
                {c.status === "active" && (st.state === "open" || st.state === "in_progress") && (
                  <p>
                    <button type="button" className="btn" disabled={busy} onClick={() => openStage(st.key)}>
                      {st.current ? "Continue the session" : st.sessions.length ? "Try this session again" : "Start the session"}
                    </button>
                  </p>
                )}
              </>
            ) : (
              st.state !== "locked" && <Formulation view={view} stage={st} active={c.status === "active"} />
            )}
          </li>
        ))}
      </ol>
      <p className="small muted">Each session passes with an average of {view.passMean} or more and no item at {view.failScore}.</p>
    </>
  );
}

function Formulation({ view, stage, active }) {
  const router = useRouter();
  // Shows what was just saved until the refreshed page brings it back.
  const [saved, setSaved] = useState(null);
  const prev = saved || stage.formulation;
  const [editing, setEditing] = useState(!prev);
  const [fields, setFields] = useState(() => Object.fromEntries(view.fields.map((f) => [f.id, prev?.[f.id] || ""])));
  const [category, setCategory] = useState(prev?.category || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const cat = (id) => view.categories.find((c) => c.id === id)?.label || id;

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await post("/api/learn/capstone", { action: "formulation", fields: { ...fields, category } });
      setSaved({ ...fields, category });
      setEditing(false);
      router.refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (!editing && prev) {
    return (
      <>
        <dl className="formulation">
          {view.fields.map((f) => <Fragment key={f.id}><dt>{f.label}</dt><dd>{prev[f.id]}</dd></Fragment>)}
          <dt>Kind of core fear</dt><dd>{cat(prev.category)}</dd>
        </dl>
        <p className="small muted">Your supervisor reads this before the live roleplay. It isn&apos;t scored.</p>
        {active && <p><button type="button" className="btn btn-secondary" onClick={() => setEditing(true)}>Revise it</button></p>}
      </>
    );
  }

  const short = view.fields.some((f) => fields[f.id].trim().length < view.formulationMin) || !category;
  return (
    <div className="formulation-form">
      <p className="small">If the client is exposed to the trigger and doesn&apos;t neutralize it with the compulsion, what do they fear will happen?</p>
      {view.fields.map((f) => (
        <FreeText key={f.id} label={`${f.label}. ${f.hint}`} rows={2} maxLength={view.formulationMax}
          value={fields[f.id]} onChange={(t) => setFields((x) => ({ ...x, [f.id]: t }))} required />
      ))}
      <fieldset className="question">
        <legend>Which kind of core fear is it?</legend>
        {view.categories.map((c) => (
          <label key={c.id} className={`option${category === c.id ? " picked" : ""}`}>
            <input type="radio" name="category" value={c.id} checked={category === c.id} onChange={() => setCategory(c.id)} />
            <span>{c.label}<span className="small muted block">{c.tests}</span></span>
          </label>
        ))}
        <p className="small muted">Categories from module 3. Source: {view.categorySource}.</p>
      </fieldset>
      {error && <p className="error-text" role="alert">{error}</p>}
      <p>
        <button type="button" className="btn" disabled={busy || short} onClick={submit}>{prev ? "Save the revision" : "Submit the formulation"}</button>
        {prev && <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>}
      </p>
    </div>
  );
}
