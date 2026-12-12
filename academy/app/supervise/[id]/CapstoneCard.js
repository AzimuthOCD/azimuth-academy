import Link from "next/link";
import { day, moment } from "../../../lib/when.js";

const STATE = { locked: "Not open yet", open: "Not started", in_progress: "In progress", passed: "Passed" };

// The week 11 capstone for supervision: the case, each stage with its
// sessions, and every version of the written formulation. Read only.
export default function CapstoneCard({ internId, capstone, rules }) {
  if (!capstone) {
    return (
      <div className="card">
        <h2>Capstone</h2>
        <p className="muted">Not started. It opens to the intern once all {rules.finalAfter} modules are passed.</p>
      </div>
    );
  }
  const v = capstone.vignette;
  const cat = (id) => capstone.categories.find((c) => c.id === id)?.label || id;
  const latest = capstone.formulations.at(-1);
  return (
    <div className="card">
      <h2>Capstone</h2>
      <p className="small muted">
        Started {day(capstone.startedAt)}. {capstone.status === "passed" ? `Passed ${day(capstone.passedAt)}.` : "In progress."}
        {" "}Each session uses its skill&apos;s rubric and the usual pass rule: an average of {rules.passMean} or more with no item at {rules.failScore}.
      </p>
      <details>
        <summary>The case: {v.title}</summary>
        <p>{v.presenting}</p>
        <p className="small">Subtype {v.subtype}, severity {v.severity}, insight {v.insight}, difficulty {v.difficulty}.</p>
        <p className="small">Obsessions: {v.profile.obsessions.join("; ")}</p>
        <p className="small">Overt rituals: {v.profile.overt_rituals.join("; ") || "none"}. Covert rituals: {v.profile.covert_rituals.join("; ") || "none"}.</p>
        <p className="small">Avoidance: {v.profile.avoidance.join("; ") || "none"}. Reassurance: {v.profile.reassurance_style}</p>
        <p className="small">Accommodation: {v.accommodation || "none"}</p>
      </details>
      <ol className="capstone-stages">
        {capstone.stages.map((st) => (
          <li key={st.key}>
            <strong>{st.label}</strong> <span className={`chip ${st.state === "passed" ? "chip-on" : ""}`}>{STATE[st.state]}</span>
            {st.kind === "session" && st.sessions.length > 0 && (
              <ul className="small">
                {st.sessions.map((s) => (
                  <li key={s.id}>
                    {day(s.startedAt)}: {s.mean != null ? `${s.mean.toFixed(1)} of 4, ${s.passed ? "passed" : "not passed"}` : s.status === "ended" ? "ended without a score" : s.status === "graded" ? "graded" : "in progress"}.
                    {" "}<Link href={`/supervise/${internId}/rehearsals/${s.id}`}>Transcript</Link>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
      <h3>Formulation</h3>
      {!latest ? <p className="muted small">Not written yet.</p> : (
        <>
          <dl className="formulation">
            <dt>Trigger</dt><dd>{latest.trigger}</dd>
            <dt>Compulsion</dt><dd>{latest.compulsion}</dd>
            <dt>Feared outcome</dt><dd>{latest.feared_outcome}</dd>
            <dt>Kind of core fear</dt><dd>{cat(latest.category)}</dd>
          </dl>
          <p className="small muted">Submitted {moment(latest.at)}{capstone.formulations.length > 1 ? `, version ${capstone.formulations.length}` : ""}. Not scored; read it against the case before the live roleplay.</p>
          {capstone.formulations.length > 1 && (
            <details>
              <summary className="small">Earlier versions</summary>
              {capstone.formulations.slice(0, -1).reverse().map((f, i) => (
                <dl key={i} className="formulation small">
                  <dt>Submitted</dt><dd>{moment(f.at)}</dd>
                  <dt>Trigger</dt><dd>{f.trigger}</dd>
                  <dt>Compulsion</dt><dd>{f.compulsion}</dd>
                  <dt>Feared outcome</dt><dd>{f.feared_outcome}</dd>
                  <dt>Kind of core fear</dt><dd>{cat(f.category)}</dd>
                </dl>
              ))}
            </details>
          )}
        </>
      )}
    </div>
  );
}
