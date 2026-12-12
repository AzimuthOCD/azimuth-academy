"use client";

import { useState } from "react";
import FreeText from "../../components/FreeText.js";
import { post } from "../post.js";

// Free-text steps: explain why answers and faded worked examples. Each field
// renders through FreeText, so the synthetic case notice is always under it.
// The server screens the text before storing or grading it; a blocked answer
// stays in the box so the intern can rephrase it.

const VERDICT = { hit: "Covered", partial: "Partly covered", missed: "Missing" };

function GradedBy({ graded }) {
  return (
    <p className="small muted">
      {graded
        ? "Feedback comes from Claude and can be wrong. Bring anything that seems off to supervision."
        : "This one couldn't be graded right now. Compare your answer with the model answer."}
    </p>
  );
}

export function ExplainStep({ step, onDone }) {
  const [text, setText] = useState("");
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      setResult(await post("/api/learn/step", { action: "explain", item: step.item.id, text }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <p className="eyebrow">Explain why · {step.position} of {step.total}</p>
      <h2 className="question-text">{step.item.prompt}</h2>
      {!result && (
        <>
          <p className="muted small">In your own words, a few sentences. Claude reads it against the key points for this question and tells you what you covered.</p>
          <FreeText label="Your answer" value={text} onChange={setText} rows={6} maxLength={2000} />
          {error && <p className="error-text" role="alert">{error}</p>}
          <button className="btn" type="button" disabled={busy || text.trim().length < 20} onClick={submit}>
            {busy ? "Reading your answer" : "Submit"}
          </button>
        </>
      )}
      {result && (
        <>
          <blockquote className="yours">{text}</blockquote>
          {result.feedback && <div className="alert alert-ok" role="status"><p>{result.feedback}</p></div>}
          <h3>Key points</h3>
          <ul className="points">
            {result.points.map((p, i) => (
              <li key={i} className={p.verdict || ""}>
                {p.verdict && <span className="chip">{VERDICT[p.verdict]}</span>} {p.point}
              </li>
            ))}
          </ul>
          {result.misconceptions.length > 0 && (
            <>
              <h3>Worth rethinking</h3>
              <ul>{result.misconceptions.map((m) => <li key={m}>{m}</li>)}</ul>
            </>
          )}
          <h3>Model answer</h3>
          <p>{result.modelAnswer}</p>
          <GradedBy graded={result.graded} />
          <button className="btn" type="button" onClick={onDone}>Next</button>
        </>
      )}
    </div>
  );
}

const FADE = ["Worked example", "Partly worked", "Your turn"];

export function WorkedStep({ step, onDone }) {
  const { item } = step;
  const blanks = item.steps.map((s, i) => (s.blank ? i : -1)).filter((i) => i >= 0);
  const [answers, setAnswers] = useState(() => blanks.map(() => ""));
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function send(body, after) {
    setBusy(true);
    setError(null);
    try {
      after(await post("/api/learn/step", body));
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  const reviewed = new Map((result?.steps || []).map((s) => [s.index, s]));
  const ready = answers.every((a) => a.trim().length >= 20);

  return (
    <div className="card">
      <p className="eyebrow">{FADE[item.fade]} · {step.position} of {step.total}</p>
      <h2>{item.title}</h2>
      <p className="case">{item.case}</p>
      {item.fade > 0 && !result && <p className="muted small">Some steps are filled in. Write the ones left blank, the way the worked example did it.</p>}
      <ol className="steps">
        {item.steps.map((s, i) => {
          const k = blanks.indexOf(i);
          const r = reviewed.get(i);
          return (
            <li key={i}>
              <strong>{s.label}</strong>
              {!s.blank && <p>{s.text}</p>}
              {s.blank && !result && (
                <FreeText label={`Step ${i + 1}: your version`} value={answers[k]} onChange={(v) => setAnswers((a) => a.map((x, j) => (j === k ? v : x)))} rows={4} maxLength={2000} />
              )}
              {s.blank && r && (
                <div className="step-review">
                  <p className="small muted">You wrote</p>
                  <blockquote className="yours">{r.yours}</blockquote>
                  {r.verdict && <p><span className="chip">{VERDICT[r.verdict]}</span> {r.feedback}</p>}
                  <p className="small muted">Reference</p>
                  <p>{r.reference}</p>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {item.takeaway && <p className="takeaway">{item.takeaway}</p>}
      {result?.overall && <div className="alert alert-ok" role="status"><p>{result.overall}</p></div>}
      {result?.takeaway && <p className="takeaway">{result.takeaway}</p>}
      {item.citation && <p className="small muted">Adapted from {item.citation}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
      {item.fade === 0 && (
        <button className="btn" type="button" disabled={busy} onClick={() => send({ action: "worked_read", item: item.id }, onDone)}>
          I&apos;ve worked through it
        </button>
      )}
      {item.fade > 0 && !result && (
        <button className="btn" type="button" disabled={busy || !ready} onClick={() => send({ action: "worked", item: item.id, answers }, (r) => { setResult(r); setBusy(false); })}>
          {busy ? "Reading your steps" : "Submit my steps"}
        </button>
      )}
      {result && (
        <>
          <GradedBy graded={result.graded} />
          <button className="btn" type="button" onClick={onDone}>Next</button>
        </>
      )}
    </div>
  );
}
