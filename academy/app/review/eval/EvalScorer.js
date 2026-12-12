"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import FreeText from "../../components/FreeText.js";

// Scores live in this browser's storage as you go, so a couple of hours of
// scoring survives a closed tab. Nothing is sent to the server: the export is
// the record, and it gets committed to eval/scores/ with the eval.
const KEY = (scorer) => `academy-eval-scores-v1:${scorer}`;

const isDone = (t, s) => t.rubric.items.every((it) => [1, 2, 3, 4].includes(s?.[it.id]));

// Storage only exists in the browser, so the scorer renders after hydration
// and reads its save once, up front.
const noop = () => () => {};
export default function EvalScorer(props) {
  const client = useSyncExternalStore(noop, () => true, () => false);
  return client ? <Scorer {...props} /> : <p className="card muted">Loading your scores.</p>;
}

function readSave(scorer) {
  try {
    return JSON.parse(localStorage.getItem(KEY(scorer)) || "null") || {};
  } catch {
    // A corrupt save starts fresh rather than breaking the page.
    return {};
  }
}

function Scorer({ set, scorer }) {
  const [saved] = useState(() => readSave(scorer));
  const [scores, setScores] = useState(saved.scores || {});
  const [notes, setNotes] = useState(saved.notes || {});
  const [at, setAt] = useState(() => Math.max(0, set.findIndex((t) => !isDone(t, saved.scores?.[t.id]))));
  const [message, setMessage] = useState(null);

  useEffect(() => {
    localStorage.setItem(KEY(scorer), JSON.stringify({ scores, notes }));
  }, [scorer, scores, notes]);

  const t = set[at];
  const done = set.filter((x) => isDone(x, scores[x.id])).length;

  function pick(itemId, n) {
    setScores((s) => ({ ...s, [t.id]: { ...s[t.id], [itemId]: n } }));
  }

  function exportScores() {
    const body = { scorer, exported_at: new Date().toISOString(), complete: done === set.length, scores, notes };
    const url = URL.createObjectURL(new Blob([JSON.stringify(body, null, 2) + "\n"], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${scorer}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function importScores(file) {
    setMessage(null);
    try {
      const body = JSON.parse(await file.text());
      if (!body || typeof body.scores !== "object") throw new Error();
      setScores(body.scores);
      setNotes(body.notes || {});
      setMessage("Scores loaded.");
    } catch {
      setMessage("That file isn't a scores export.");
    }
  }

  if (!set.length) return <p className="card">No eval transcripts found.</p>;

  return (
    <>
      <div className="card">
        <p><strong>{done} of {set.length} scored.</strong> Your scores save in this browser as you go.</p>
        <div className="module-grid">
          {set.map((x, i) => (
            <button key={x.id} type="button" className={`module-tile ${i === at ? "active" : ""}`} onClick={() => setAt(i)}>
              <span className="tile-n">{x.id}</span>
              <span className="small muted">{isDone(x, scores[x.id]) ? "Scored" : "Not yet"}</span>
            </button>
          ))}
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          <button type="button" className="btn" onClick={exportScores}>Download scores</button>
          <label className="btn btn-secondary">
            Load a scores file
            <input type="file" accept="application/json,.json" hidden onChange={(e) => e.target.files?.[0] && importScores(e.target.files[0])} />
          </label>
        </div>
        {message && <p className="small" role="status">{message}</p>}
      </div>

      <h2>Transcript {t.id}: {t.skillLabel}</h2>
      <div className="card">
        <p className="small muted">What the intern was told</p>
        <p>{t.vignette.presenting}</p>
        <details>
          <summary>Hidden profile the client played</summary>
          <ul className="small">
            <li>Subtype: {t.vignette.subtype}. Severity: {t.vignette.severity}. Insight: {t.vignette.insight}. Difficulty: {t.vignette.difficulty}.</li>
            <li>Obsessions: {t.vignette.profile.obsessions.join("; ")}</li>
            <li>Overt rituals: {t.vignette.profile.overt_rituals.join("; ") || "none"}</li>
            <li>Covert rituals: {t.vignette.profile.covert_rituals.join("; ") || "none"}</li>
            <li>Reassurance seeking: {t.vignette.profile.reassurance_style}</li>
            <li>Avoidance: {t.vignette.profile.avoidance.join("; ") || "none"}</li>
            <li>Accommodation: {t.vignette.accommodation || "none"}</li>
            {t.vignette.profile.parent && <li>Parent: {t.vignette.profile.parent}</li>}
          </ul>
        </details>
      </div>

      <div className="card transcript">
        {t.turns.map((turn, i) => (
          <div key={i} className={`turn ${turn.role}`}>
            <span className="who">{turn.role === "intern" ? "Intern" : "Client"}</span>
            <p>{turn.body}</p>
          </div>
        ))}
      </div>

      <div className="card">
        <h3>{t.rubric.title}</h3>
        {t.rubric.items.map((it) => (
          <fieldset key={it.id} className="question">
            <legend>{it.label}</legend>
            {[4, 3, 2, 1].map((n) => (
              <label key={n} className={`option${scores[t.id]?.[it.id] === n ? " picked" : ""}`}>
                <input type="radio" name={`${t.id}-${it.id}`} value={n} checked={scores[t.id]?.[it.id] === n} onChange={() => pick(it.id, n)} />
                <span><strong>{n}</strong> {it.anchors[n]}</span>
              </label>
            ))}
          </fieldset>
        ))}
        <FreeText
          label="Notes (optional): anything that drove your scores"
          rows={3}
          maxLength={1000}
          value={notes[t.id] || ""}
          onChange={(v) => setNotes((x) => ({ ...x, [t.id]: v }))}
        />
        <div className="row">
          <button type="button" className="btn btn-secondary" disabled={at === 0} onClick={() => setAt(at - 1)}>Previous</button>
          <button type="button" className="btn" disabled={at === set.length - 1} onClick={() => setAt(at + 1)}>Next</button>
        </div>
      </div>
    </>
  );
}
