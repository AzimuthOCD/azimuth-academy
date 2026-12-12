"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Question from "../Question.js";
import { post } from "../post.js";
import { ExplainStep, WorkedStep } from "./FreeTextSteps.js";

// Renders whatever step the server says is next. After each step the page
// refreshes and the server decides again, so order and gating live in one
// place (lib/learn.js) and a reload never skips anything.
export default function StepView({ step, offer }) {
  const router = useRouter();
  const next = () => router.refresh();

  switch (step.kind) {
    case "pretest":
      return (
        <div className="card">
          <p className="eyebrow">Pretest · question {step.position} of {step.total}</p>
          <p className="muted small">This doesn&apos;t count. Guessing before you study helps you learn the material when you get to it, so take your best guess.</p>
          <Question item={step.item} onAnswer={(choice) => post("/api/learn/step", { action: "answer", item: step.item.id, choice })}>
            <button className="btn" type="button" onClick={next}>Next</button>
          </Question>
        </div>
      );
    case "chunk":
      return <Chunk step={step} onDone={next} />;
    case "retrieval":
      return (
        <div className="card">
          <p className="eyebrow">Section {step.position} of {step.total} · check yourself</p>
          <p className="muted small">From memory, without scrolling back: {step.chunkTitle}</p>
          <Question item={step.item} onAnswer={(choice) => post("/api/learn/step", { action: "answer", item: step.item.id, choice })}>
            <button className="btn" type="button" onClick={next}>Next</button>
          </Question>
        </div>
      );
    case "explain":
      return <ExplainStep step={step} onDone={next} />;
    case "worked":
      return <WorkedStep step={step} onDone={next} />;
    case "checkpoint":
      return <Checkpoint step={step} onDone={next} />;
    case "checkpoint_wait":
      return (
        <div className="card">
          <h2>Checkpoint</h2>
          <p>Your best score so far is {Math.round((step.best ?? 0) * 100)}%. You can retake the checkpoint after {retakeTime(step.until)}.</p>
          <p className="muted">Use the time to reread the sections you missed. Questions you&apos;ve already answered also come back in your daily review.</p>
          <p><Link href="/learn">Back to your training</Link></p>
        </div>
      );
    case "attitudes":
      return (
        <div className="card">
          <h2>A short check first</h2>
          <p>Before this module, answer a few statements about exposure therapy ({step.label.toLowerCase()} check). It takes about five minutes and there are no right answers.</p>
          <p><Link className="btn" href="/learn/attitudes">Start the check</Link></p>
        </div>
      );
    case "awaiting_rehearsal":
      return <RehearsalOffer offer={offer} module={step.module.number} />;
    case "passed":
      return (
        <div className="card">
          <h2>Module passed</h2>
          <p>Its questions now come back in your daily review on a schedule, so the material stays with you.</p>
          <p><Link className="btn" href="/learn">Back to your training</Link></p>
        </div>
      );
    default:
      return null;
  }
}

// Fixed to Central time, the practice's zone, so the server render and the
// browser agree (a local format would differ and break hydration).
function retakeTime(iso) {
  const t = new Date(iso).toLocaleString("en-US", { timeZone: "America/Chicago", weekday: "long", hour: "numeric", minute: "2-digit" });
  return `${t} Central`;
}

function Chunk({ step, onDone }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const { chunk } = step;

  async function done() {
    setBusy(true);
    setError(null);
    try {
      await post("/api/learn/step", { action: "read", chunk: chunk.id });
      onDone();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <article className="card">
      <p className="eyebrow">Section {step.position} of {step.total}</p>
      <h2>{chunk.title}</h2>
      {chunk.body.split(/\n{2,}/).map((p, i) => <p key={i}>{p}</p>)}
      {chunk.citation && <p className="small muted">Adapted from {chunk.citation}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
      <button className="btn" type="button" disabled={busy} onClick={done}>
        {chunk.hasQuestion ? "I've read this. Ask me" : "Next section"}
      </button>
    </article>
  );
}

function Checkpoint({ step, onDone }) {
  const [answers, setAnswers] = useState({});
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const left = step.items.length - Object.keys(answers).length;

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      setResult(await post("/api/learn/checkpoint", { module: step.module.number, answers }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (result) {
    const pct = Math.round(result.score * 100);
    return (
      <div className="card">
        <h2>{result.passed ? "Checkpoint passed" : "Not yet"}</h2>
        <p>You got {result.right} of {result.total} ({pct}%). {Math.round(result.pass * 100)}% passes.</p>
        {result.passed ? (
          <ol className="results">
            {result.items.map((it, i) => (
              <li key={i} className={it.correct ? "right" : "wrong"}>
                <strong>{it.stem}</strong>
                {!it.correct && <span className="block small">You chose: {it.chose}</span>}
                <span className="block small">Answer: {it.answerText}</span>
                <span className="block small muted">{it.rationale}</span>
              </li>
            ))}
          </ol>
        ) : (
          <>
            {result.revisit.length > 0 && (
              <>
                <p>Reread these sections before you try again:</p>
                <ul>{result.revisit.map((t) => <li key={t}>{t}</li>)}</ul>
              </>
            )}
            <p className="muted">You can retake it in {result.retryHours} hours. The answers aren&apos;t shown, so the retake still tells you something.</p>
          </>
        )}
        <button className="btn" type="button" onClick={onDone}>Continue</button>
      </div>
    );
  }

  return (
    <div className="card">
      <h2>Checkpoint</h2>
      <p className="muted small">
        {step.items.length} questions. Answer all of them, then submit. You&apos;ll see your score at the end.
        {step.best != null ? ` Your best so far is ${Math.round(step.best * 100)}%.` : ""}
      </p>
      {step.items.map((item, i) => (
        <Question key={item.id} item={item} number={i + 1} picked={answers[item.id]} onPick={(c) => setAnswers((a) => ({ ...a, [item.id]: c }))} />
      ))}
      {error && <p className="error-text" role="alert">{error}</p>}
      <button className="btn" type="button" disabled={left > 0 || busy} onClick={submit}>
        {left > 0 ? `${left} left to answer` : "Submit checkpoint"}
      </button>
    </div>
  );
}

function RehearsalOffer({ offer, module }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const r = await post("/api/rehearse", { module });
      router.push(`/rehearse/${r.id}`);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  if (!offer) return null;
  const graded = offer.past.filter((p) => p.mean != null);
  return (
    <div className="card">
      <h2>Checkpoint passed. Rehearsal next</h2>
      <p>
        Skill: {offer.label}. Practice it with a simulated client, then get scored against the rubric. A pass finishes the module. Plan on 20 to 30 minutes.
      </p>
      {!offer.ready && <p className="muted">This rehearsal is still being reviewed. Your supervisor will let you know when it&apos;s ready.</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
      {offer.ready && (
        <button className="btn" type="button" disabled={busy} onClick={start}>
          {offer.current ? "Continue your session" : graded.length ? "Start another session" : "Start the rehearsal"}
        </button>
      )}
      {graded.length > 0 && (
        <>
          <h3>Your sessions</h3>
          <ul>
            {graded.map((p) => (
              <li key={p.id}>
                <Link href={`/rehearse/${p.id}`}>Average {p.mean.toFixed(1)} of 4</Link>{p.passed ? " · passed" : ""}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
