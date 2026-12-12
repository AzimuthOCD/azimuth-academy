"use client";

import { useState } from "react";

// One multiple choice question. Options arrive shuffled, each with its
// original index; the server grades the index and sends the feedback back.
// With onAnswer it checks one question at a time; with onPick it only
// records the choice (the checkpoint grades all of them at once).
// Children render under the feedback, for the button that moves on.
export default function Question({ item, onAnswer, onPick, picked, number, children }) {
  const [choice, setChoice] = useState(picked ?? null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const name = `q-${item.id}`;

  async function check() {
    setBusy(true);
    setError(null);
    try {
      setResult(await onAnswer(choice));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset className="question">
      <legend>{number ? <span className="muted">{number}. </span> : null}{item.stem}</legend>
      {item.options.map((o) => {
        const state = result ? (o.i === result.answer ? " right" : o.i === choice ? " wrong" : "") : "";
        return (
          <label key={o.i} className={`option${choice === o.i ? " picked" : ""}${state}`}>
            <input
              type="radio" name={name} value={o.i} checked={choice === o.i} disabled={Boolean(result)}
              onChange={() => { setChoice(o.i); onPick?.(o.i); }}
            />
            <span>{o.text}</span>
          </label>
        );
      })}
      {item.citation && <p className="small muted">Source: {item.citation}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
      {onAnswer && !result && (
        <button className="btn" type="button" disabled={choice == null || busy} onClick={check}>Check answer</button>
      )}
      {result && (
        <div className={`alert ${result.correct ? "alert-ok" : "alert-warn"}`} role="status">
          <strong>{result.correct ? "That's right." : `The answer is: ${result.answerText}`}</strong>
          <p>{result.rationale}</p>
        </div>
      )}
      {result && children}
    </fieldset>
  );
}
