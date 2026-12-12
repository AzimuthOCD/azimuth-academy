import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { currentUser, hasRole } from "../../../../../lib/auth.js";
import { LearnError } from "../../../../../lib/learn.js";
import { rehearsalForSupervisor } from "../../../../../lib/supervision.js";
import { moment } from "../../../../../lib/when.js";

export const dynamic = "force-dynamic";

// A rehearsal as the supervisor reviews it before consultation: the case,
// the hidden profile, the full transcript and what the grader said.
export default async function RehearsalReview({ params }) {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (!hasRole(user, "program_supervisor", "site_supervisor", "admin")) redirect("/");
  const { id, rid } = await params;
  if (!/^\d+$/.test(id) || !/^\d+$/.test(rid)) notFound();
  let r;
  try {
    r = rehearsalForSupervisor(user, Number(id), Number(rid));
  } catch (e) {
    if (e instanceof LearnError && e.status === 404) notFound();
    throw e;
  }
  const p = r.vignette.profile;

  return (
    <main className="wide">
      <p className="small"><Link href={`/supervise/${r.intern.id}`}>Back to {r.intern.name}</Link></p>
      <h1>Rehearsal: {r.skillLabel}</h1>
      <p className="small muted">{r.capstone ? "Capstone" : r.maintenance ? "Monthly maintenance rehearsal" : `Module ${r.module}`}. Started {moment(r.startedAt)}.{r.endedAt ? ` Ended ${moment(r.endedAt)}.` : ""}</p>

      <div className="card">
        <h2>The case</h2>
        <p>{r.vignette.presenting}</p>
        <ul className="small">
          <li>Subtype: {r.vignette.subtype}. Severity: {r.vignette.severity}. Insight: {r.vignette.insight}. Difficulty: {r.vignette.difficulty}.</li>
          <li>Obsessions: {p.obsessions.join("; ")}</li>
          <li>Overt rituals: {p.overt_rituals.join("; ") || "none"}</li>
          <li>Covert rituals: {p.covert_rituals.join("; ") || "none"}</li>
          <li>Reassurance seeking: {p.reassurance_style}</li>
          <li>Avoidance: {p.avoidance.join("; ") || "none"}</li>
          <li>Accommodation: {r.vignette.accommodation || "none"}</li>
          {p.parent && <li>Parent: {p.parent}</li>}
        </ul>
      </div>

      {r.result ? (
        <div className="card">
          <h2>{r.result.passed ? "Passed" : "Not passed"}: {r.result.mean.toFixed(1)} of 4</h2>
          <table className="scores">
            <tbody>
              {r.result.scores.map((s) => (
                <tr key={s.id} className={s.score <= 1 ? "low" : ""}>
                  <th scope="row">{s.label}</th>
                  <td className="num">{s.score}</td>
                  <td className="small">{s.rationale}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {r.result.strengths.length > 0 && <><h3>Strengths the grader quoted</h3>{r.result.strengths.map((q, i) => <figure key={i}><blockquote className="yours">{q.quote}</blockquote><figcaption>{q.why}</figcaption></figure>)}</>}
          {r.result.misses.length > 0 && <><h3>Misses the grader quoted</h3>{r.result.misses.map((q, i) => <figure key={i}><blockquote className="yours">{q.quote}</blockquote><figcaption>{q.why}</figcaption></figure>)}</>}
          <h3>What the intern was told to try next</h3>
          <p>{r.result.tryNext}</p>
          <p className="small muted">Scored by Claude ({r.result.model}). Scores can be wrong; your judgment in consultation is what counts.</p>
        </div>
      ) : (
        <div className="card"><p className="muted">Not scored{r.status === "ended" ? ": the session ended too short to grade, or grading didn't go through." : " yet: the session is still open."}</p></div>
      )}

      <div className="card">
        <h2>Transcript</h2>
        {r.turns.length === 0 ? <p className="muted">No turns yet.</p> : r.turns.map((t, i) => (
          <div key={i} className={`turn ${t.role}`}>
            {t.role !== "system" && <span className="who">{t.role === "intern" ? "Intern" : "Client"}</span>}
            <p>{t.body}</p>
          </div>
        ))}
      </div>
    </main>
  );
}
