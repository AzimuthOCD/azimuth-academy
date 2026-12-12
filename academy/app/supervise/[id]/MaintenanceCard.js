import Link from "next/link";
import { day } from "../../../lib/when.js";

const pct = (x) => `${Math.round(x * 100)}%`;

// Maintenance after final signoff, read only. Nothing here gates anything;
// overdue and low results are highlighted for consultation.
export default function MaintenanceCard({ internId, m }) {
  if (!m) {
    return (
      <div className="card">
        <h2>Maintenance</h2>
        <p className="muted">Starts at the final competency signoff: review sets at about 1, 2 and 3 months and one rehearsal a month.</p>
      </div>
    );
  }
  const r = m.rules;
  return (
    <div className="card">
      <h2>Maintenance</h2>
      <p className="small muted">
        Since the final signoff on {day(m.startedAt)} ({m.days} days).{m.active ? "" : " The intern isn't active, so nothing new comes due."}
        {" "}Overdue means {r.graceDays} days past due. Sets under {pct(r.flagBelow)} and rehearsals that didn&apos;t pass are highlighted. Nothing here is gated.
      </p>
      <h3>Review sets</h3>
      <div className="table-wrap"><table className="scores">
        <thead><tr><th>Set</th><th>Opens</th><th>Result</th></tr></thead>
        <tbody>
          {m.sets.map((s) => (
            <tr key={s.number} className={s.flagged || s.overdue ? "low" : ""}>
              <td>{s.number}</td>
              <td>{day(s.opensAt)}</td>
              <td>{s.done ? `${pct(s.score)} on ${day(s.completedAt)}` : s.overdue ? "Overdue" : s.open ? <span className="muted">not done yet</span> : <span className="muted">upcoming</span>}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
      <h3>Monthly rehearsals</h3>
      <div className="table-wrap"><table className="scores">
        <thead><tr><th>Month</th><th>Skill</th><th>Result</th><th></th></tr></thead>
        <tbody>
          {[...m.months].reverse().map((mo) => (
            <tr key={mo.month} className={mo.flagged || mo.overdue ? "low" : ""}>
              <td>{mo.month}<br /><span className="small muted">by {day(mo.endsAt)}</span></td>
              <td>{mo.skillLabel}{mo.graded?.subtype ? <><br /><span className="small muted">{mo.graded.subtype} case</span></> : null}</td>
              <td>{mo.graded ? `${mo.graded.mean.toFixed(1)} of 4, ${mo.graded.passed ? "passed" : "not passed"}` : mo.overdue ? "Overdue" : mo.state === "missed" ? "Not done" : <span className="muted">{mo.state === "in_progress" ? "in progress" : "not started"}</span>}</td>
              <td>{mo.graded && <Link href={`/supervise/${internId}/rehearsals/${mo.graded.id}`}>Transcript</Link>}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
    </div>
  );
}
