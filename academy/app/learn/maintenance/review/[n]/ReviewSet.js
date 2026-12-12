"use client";

import { useState } from "react";
import Link from "next/link";
import Question from "../../../Question.js";
import { post } from "../../../post.js";

// A maintenance review set: questions from every module, answered together,
// with the answers shown at the end. Nothing here is gated; the score goes
// to your supervisor's dashboard.
export default function ReviewSet({ set }) {
  const [items, setItems] = useState(null);
  const [answers, setAnswers] = useState({});
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function call(body, then) {
    setBusy(true);
    setError(null);
    try {
      then(await post("/api/learn/maintenance", body));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (result) {
    return (
      <div className="card">
        <h2>{result.right} of {result.total} ({Math.round(result.score * 100)}%)</h2>
        <p className="muted small">{result.score < result.flagBelow ? "Worth going over with your supervisor. " : ""}Here are the answers.</p>
        <ol className="results">
          {result.items.map((it, i) => (
            <li key={i} className={it.correct ? "right" : "wrong"}>
              <strong>{it.stem}</strong>
              <span className="block small muted">Module {it.moduleNumber}</span>
              {!it.correct && <span className="block small">You chose: {it.chose}</span>}
              <span className="block small">Answer: {it.answerText}</span>
              <span className="block small muted">{it.rationale}</span>
              {it.citation && <span className="block small muted">Source: {it.citation}</span>}
            </li>
          ))}
        </ol>
        <p><Link className="btn" href="/learn/maintenance">Back to maintenance</Link></p>
      </div>
    );
  }

  if (!items) {
    return (
      <div className="card">
        <p>Questions from every module, about 10 minutes. Answer them all, then submit. You&apos;ll see the answers at the end.</p>
        {error && <p className="error-text" role="alert">{error}</p>}
        <p><button type="button" className="btn" disabled={busy} onClick={() => call({ action: "open", set }, (r) => setItems(r.items))}>Start</button></p>
      </div>
    );
  }

  const left = items.length - Object.keys(answers).length;
  return (
    <div className="card">
      {items.map((item, i) => (
        <Question key={item.id} item={item} number={i + 1} picked={answers[item.id]} onPick={(c) => setAnswers((a) => ({ ...a, [item.id]: c }))} />
      ))}
      {error && <p className="error-text" role="alert">{error}</p>}
      <button className="btn" type="button" disabled={left > 0 || busy} onClick={() => call({ action: "submit", set, answers }, setResult)}>
        {left > 0 ? `${left} left to answer` : "Submit"}
      </button>
    </div>
  );
}
