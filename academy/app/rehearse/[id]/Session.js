"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import FreeText from "../../components/FreeText.js";
import SyntheticNotice from "../../components/SyntheticNotice.js";
import { post } from "../../learn/post.js";

// The rehearsal screen. The notice sits at the top of every roleplay screen
// (spec, hard rule 1) as well as under the message box. The client never
// breaks role; typing /pause, or the Pause button, steps out.
export default function Session({ initial }) {
  const router = useRouter();
  const [turns, setTurns] = useState(initial.turns);
  const [status, setStatus] = useState(initial.status);
  const [count, setCount] = useState(initial.internTurns);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [note, setNote] = useState(null);
  const end = useRef(null);
  const api = `/api/rehearse/${initial.id}`;

  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [turns.length]);

  async function act(body, after) {
    setBusy(true);
    setError(null);
    try {
      after(await post(api, body));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  function send() {
    const t = text.trim();
    if (!t) return;
    if (t.toLowerCase() === "/pause") {
      act({ action: "pause" }, () => { setStatus("paused"); setText(""); setTurns((x) => [...x, { role: "system", body: "Session paused." }]); });
      return;
    }
    act({ action: "turn", text: t }, (r) => {
      setTurns((x) => [...x, { role: "intern", body: t }, { role: "client", body: r.reply }]);
      setCount(r.internTurns);
      setText("");
    });
  }

  const finish = () => act({ action: "end" }, (r) => {
    if (r.graded) router.refresh();
    else { setStatus("ended"); setNote(r.reason); }
  });

  if (initial.status === "graded" && initial.result) return <Result view={initial} turns={turns} />;

  const live = status === "active";
  const canGrade = count >= initial.minTurns;
  return (
    <>
      <SyntheticNotice id="rehearsal-notice" />
      <div className="card">
        <p className="eyebrow">What you know going in</p>
        <p>{initial.presenting}</p>
        <p className="small muted">
          You&apos;re the therapist, practicing {initial.skillLabel}. Aim for 20 to 30 minutes. The client stays in character the whole time; type /pause or use Pause to step out. When you&apos;re done, end the session for feedback{canGrade ? "" : ` (it needs at least ${initial.minTurns} of your turns to be scored)`}.
        </p>
      </div>

      <div className="card transcript" aria-live="polite">
        {turns.length === 0 && <p className="muted">You start. Open the session the way you would with a real client.</p>}
        {turns.map((t, i) => (
          <div key={i} className={`turn ${t.role}`}>
            {t.role !== "system" && <span className="who">{t.role === "intern" ? "You" : "Client"}</span>}
            <p>{t.body}</p>
          </div>
        ))}
        {busy && live && <p className="turn client typing muted">Client is thinking</p>}
        <div ref={end} />
      </div>

      {error && <p className="error-text" role="alert">{error}</p>}
      {note && <div className="alert alert-warn" role="status">{note}</div>}

      {live && (
        <div className="card">
          <FreeText label="Your turn" value={text} onChange={setText} rows={3} maxLength={1500} />
          <div className="row">
            <button className="btn" type="button" disabled={busy || !text.trim()} onClick={send}>Send</button>
            <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => act({ action: "pause" }, () => { setStatus("paused"); setTurns((x) => [...x, { role: "system", body: "Session paused." }]); })}>Pause</button>
          </div>
          <p className="small muted">{count} of your turns so far.</p>
        </div>
      )}

      {status === "paused" && (
        <div className="card">
          <h2>Paused</h2>
          <p className="muted">The client is waiting. Take a breath, check the rubric in your notes, or end here for feedback.</p>
          <div className="row">
            <button className="btn" type="button" disabled={busy} onClick={() => act({ action: "resume" }, () => { setStatus("active"); setTurns((x) => [...x, { role: "system", body: "Session resumed." }]); })}>Resume</button>
            <button className="btn btn-secondary" type="button" disabled={busy} onClick={finish}>End and get feedback</button>
          </div>
        </div>
      )}

      {live && (
        <p><button className="btn btn-secondary" type="button" disabled={busy} onClick={finish}>{busy ? "Working" : "End and get feedback"}</button></p>
      )}

      {status === "ended" && (
        <div className="card">
          {canGrade && <button className="btn" type="button" disabled={busy} onClick={finish}>{busy ? "Scoring" : "Try scoring again"}</button>}
          <p><Link href={initial.back.href}>Back to {initial.back.label}</Link></p>
        </div>
      )}
    </>
  );
}

function Result({ view, turns }) {
  const r = view.result;
  return (
    <>
      <SyntheticNotice id="rehearsal-notice" />
      <div className="card">
        <h2>{r.passed ? (view.capstone ? "Session passed" : "Rehearsal passed") : "Not passed yet"}</h2>
        <p>Average {r.mean.toFixed(1)} of 4. A pass needs an average of {r.passMean} or more with no item at 1.</p>
        <table className="scores">
          <tbody>
            {r.scores.map((s) => (
              <tr key={s.id} className={s.score <= 1 ? "low" : ""}>
                <th scope="row">{s.label}</th>
                <td className="num">{s.score}</td>
                <td className="small">{s.rationale}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {r.strengths.length > 0 && (
        <div className="card">
          <h3>What worked</h3>
          {r.strengths.map((q, i) => <figure key={i}><blockquote className="yours">{q.quote}</blockquote><figcaption>{q.why}</figcaption></figure>)}
        </div>
      )}
      {r.misses.length > 0 && (
        <div className="card">
          <h3>What to look at</h3>
          {r.misses.map((q, i) => <figure key={i}><blockquote className="yours">{q.quote}</blockquote><figcaption>{q.why}</figcaption></figure>)}
        </div>
      )}
      <div className="card">
        <h3>Try next time</h3>
        <p>{r.tryNext}</p>
        <p className="small muted">Scores come from Claude and can be wrong. Your supervisor reviews this transcript with you in consultation.</p>
      </div>
      {view.profile && (
        <details className="card">
          <summary>The client&apos;s hidden profile</summary>
          <ul className="small">
            <li>Obsessions: {view.profile.obsessions.join("; ")}</li>
            <li>Overt rituals: {view.profile.overt_rituals.join("; ") || "none"}</li>
            <li>Covert rituals: {view.profile.covert_rituals.join("; ") || "none"}</li>
            <li>Reassurance seeking: {view.profile.reassurance_style}</li>
            <li>Avoidance: {view.profile.avoidance.join("; ") || "none"}</li>
            <li>Accommodation: {view.profile.accommodation || "none"}</li>
          </ul>
        </details>
      )}
      <details className="card">
        <summary>Transcript</summary>
        {turns.map((t, i) => (
          <div key={i} className={`turn ${t.role}`}>
            {t.role !== "system" && <span className="who">{t.role === "intern" ? "You" : "Client"}</span>}
            <p>{t.body}</p>
          </div>
        ))}
      </details>
      <p><Link className="btn" href={view.back.href}>Back to {view.back.label}</Link></p>
    </>
  );
}
