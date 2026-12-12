import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { currentUser, hasRole } from "../../../lib/auth.js";
import { LearnError } from "../../../lib/learn.js";
import { internDetail, SIGNOFF_LABELS } from "../../../lib/supervision.js";
import { day, moment, pct } from "../../../lib/when.js";
import SignoffPanel from "./SignoffPanel.js";

export const dynamic = "force-dynamic";

const STATE_LABELS = { locked: "Locked", open: "Started", pretest_done: "Started", content_done: "Started", passed: "Passed" };
const TIMEPOINTS = { baseline: "Baseline", week4: "Week 4", completion: "Completion" };

export default async function InternDashboard({ params }) {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (!hasRole(user, "program_supervisor", "site_supervisor", "admin")) redirect("/");
  const { id } = await params;
  if (!/^\d+$/.test(id)) notFound();
  let d;
  try {
    d = internDetail(user, Number(id));
  } catch (e) {
    if (e instanceof LearnError && e.status === 404) notFound();
    throw e;
  }
  const { intern, modules, retention, checkpoints, rehearsals, beliefs, signoffs, clearance, actions, rules } = d;

  return (
    <main className="wide">
      <p className="small"><Link href="/supervise">All interns</Link></p>
      <h1>{intern.name}</h1>
      <p className="small muted">
        {intern.programName ? `${intern.programName}. ` : ""}
        Program supervisor: {intern.programSupervisor || "not assigned"}. Site supervisors: {intern.siteSupervisors.join(", ") || "not assigned"}.
      </p>
      <p className="queue-meta">
        <span className={`chip ${clearance.colead ? "chip-on" : ""}`}>{clearance.colead ? "Cleared to co-lead" : "Not cleared to co-lead"}</span>
        <span className={`chip ${clearance.solo ? "chip-on" : ""}`}>{clearance.solo ? "Cleared for solo ERP cases" : "Not cleared for solo cases"}</span>
      </p>

      <div className="card">
        <h2>Modules</h2>
        <div className="table-wrap"><table className="scores">
          <thead><tr><th>Module</th><th>Status</th><th>Best checkpoint</th><th>Best rehearsal</th></tr></thead>
          <tbody>
            {modules.map((m) => (
              <tr key={m.number}>
                <td>{m.number}. {m.title}</td>
                <td>{STATE_LABELS[m.state]}{m.passedAt ? <span className="small muted"> {day(m.passedAt)}</span> : null}</td>
                <td>{m.checkpointBest == null ? <span className="muted">none</span> : pct(m.checkpointBest)}</td>
                <td>{!m.needsRehearsal ? <span className="muted">not needed</span> : m.rehearsalBest ? `${m.rehearsalBest.toFixed(1)} of 4` : <span className="muted">none</span>}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
        <p className="small muted">Checkpoints pass at {pct(rules.checkpointPass)}. From module 3, a module also needs a rehearsal pass: an average of {rules.passMean} or more with no item at {rules.failScore}.</p>
      </div>

      <div className="card">
        <h2>Review retention</h2>
        <p>
          Last {retention.windowDays} days: {pct(retention.recentRate)} right across {retention.recentReviews} review{retention.recentReviews === 1 ? "" : "s"}.
          {" "}All time: {pct(retention.allRate)} across {retention.allReviews}.
        </p>
        <p className="small muted">{retention.cards} cards in their spaced review, {retention.due} due now.{retention.lastReview ? ` Last review ${moment(retention.lastReview)}.` : " No reviews yet."}</p>
      </div>

      <div className="card">
        <h2>Rehearsals</h2>
        {rehearsals.length === 0 ? <p className="muted">No rehearsals yet. They start at module 3.</p> : (
          <div className="table-wrap"><table className="scores">
            <thead><tr><th>When</th><th>Skill</th><th>Result</th><th></th></tr></thead>
            <tbody>
              {rehearsals.map((r) => (
                <tr key={r.id} className={r.passed === false ? "low" : ""}>
                  <td>{day(r.startedAt)}<br /><span className="small muted">Module {r.module}</span></td>
                  <td>{r.skillLabel}<br /><span className="small muted">{r.internTurns} intern turns</span></td>
                  <td>{r.mean != null ? `${r.mean.toFixed(1)} of 4, ${r.passed ? "passed" : "not passed"}` : <span className="muted">{r.status === "graded" ? "graded" : r.status === "ended" ? "ended without a score" : "in progress"}</span>}</td>
                  <td><Link href={`/supervise/${intern.id}/rehearsals/${r.id}`}>Transcript</Link></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>

      <div className="card">
        <h2>Checkpoint attempts</h2>
        {checkpoints.length === 0 ? <p className="muted">None yet.</p> : (
          <div className="table-wrap"><table className="scores">
            <thead><tr><th>When</th><th>Module</th><th>Score</th></tr></thead>
            <tbody>
              {checkpoints.map((c, i) => (
                <tr key={i} className={c.passed ? "" : "low"}>
                  <td>{day(c.at)}</td><td>{c.module}</td><td>{pct(c.score)} {c.passed ? "" : <span className="small muted">not passed</span>}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>

      <div className="card">
        <h2>Beliefs about exposure</h2>
        {beliefs.length === 0 ? (
          <p className="muted">No responses yet. The attitudes check comes at baseline, week 4 and completion; it&apos;s being built next.</p>
        ) : (
          <div className="table-wrap"><table className="scores">
            <thead><tr><th>When</th><th>Timepoint</th><th>Total</th></tr></thead>
            <tbody>
              {beliefs.map((b, i) => <tr key={i}><td>{day(b.at)}</td><td>{TIMEPOINTS[b.timepoint]}</td><td>{b.total ?? "none"}</td></tr>)}
            </tbody>
          </table></div>
        )}
      </div>

      <SignoffPanel
        internId={intern.id}
        actions={actions}
        labels={SIGNOFF_LABELS}
        requireCosign={intern.requireCosign}
        signoffs={signoffs.map((s) => ({ ...s, when: moment(s.at), revokedWhen: s.revokedAt ? moment(s.revokedAt) : null }))}
        rules={rules}
      />
      <p className="small muted">This app supports supervision. It isn&apos;t supervision. Final competency signoff belongs to the intern&apos;s program supervisor{intern.requireCosign ? ", with an Azimuth site supervisor's co-sign" : ""}.</p>
    </main>
  );
}
