"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { post } from "../post.js";

export default function AttitudesForm({ timepoint, items, scale }) {
  const router = useRouter();
  const [answers, setAnswers] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const left = items.filter((it) => !answers[it.id]).length;

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await post("/api/learn/attitudes", { timepoint, answers });
      router.push("/learn");
      router.refresh();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <>
      {items.map((it, i) => (
        <fieldset key={it.id} className="question likert">
          <legend><span className="muted">{i + 1}. </span>{it.statement}</legend>
          <div className="likert-options">
            {scale.map(([v, label]) => (
              <label key={v} className={`option${answers[it.id] === v ? " picked" : ""}`}>
                <input type="radio" name={`a-${it.id}`} value={v} checked={answers[it.id] === v} onChange={() => setAnswers((a) => ({ ...a, [it.id]: v }))} />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      {error && <p className="error-text" role="alert">{error}</p>}
      <p>
        <button type="button" className="btn" disabled={busy || left > 0} onClick={submit}>Submit</button>
        {left > 0 && <span className="small muted"> {left} left to answer</span>}
      </p>
    </>
  );
}
