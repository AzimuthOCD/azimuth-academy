import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser, hasRole } from "../../lib/auth.js";
import { internList, RETENTION_WINDOW_DAYS } from "../../lib/supervision.js";
import { day, pct } from "../../lib/when.js";

export const dynamic = "force-dynamic";

// Every intern this person supervises. Program supervisors see their own
// interns; site supervisors and admin see everyone (lib/supervision.js).
export default async function Supervise() {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (!hasRole(user, "program_supervisor", "site_supervisor", "admin")) redirect("/");
  const interns = internList(user);

  return (
    <main className="wide">
      <h1>Supervision</h1>
      <p className="muted">Review each intern&apos;s rehearsal transcripts before your consultation. Scores come from Claude and are a starting point for supervision, not a verdict.</p>
      {interns.length === 0 ? (
        <div className="card">
          <p>{hasRole(user, "site_supervisor", "admin") ? "No interns yet." : "No interns are assigned to you yet. An Azimuth admin assigns them."}</p>
        </div>
      ) : (
        <ul className="intern-list">
          {interns.map((i) => (
            <li key={i.id} className="card">
              <h2><Link href={`/supervise/${i.id}`}>{i.name}</Link></h2>
              <p className="small muted">{i.status === "active" ? "" : `${i.status}. `}{i.passed} of {i.modules} modules passed{i.current ? `, working on module ${i.current}` : ""}.{i.capstone === "passed" ? " Capstone passed." : i.capstone === "active" ? " Capstone in progress." : ""}</p>
              <p className="small">
                Review retention, last {RETENTION_WINDOW_DAYS} days: {pct(i.retention)}. {i.due} review{i.due === 1 ? "" : "s"} due.
                {i.lastRehearsal ? ` Last scored rehearsal ${day(i.lastRehearsal.at)}: ${i.lastRehearsal.mean.toFixed(1)} of 4, ${i.lastRehearsal.passed ? "passed" : "not passed"}.` : " No scored rehearsals yet."}
              </p>
              <p className="queue-meta">
                <span className={`chip ${i.clearance.colead ? "chip-on" : ""}`}>{i.clearance.colead ? "Cleared to co-lead" : "Not cleared to co-lead"}</span>
                <span className={`chip ${i.clearance.solo ? "chip-on" : ""}`}>{i.clearance.solo ? "Cleared for solo ERP cases" : "Not cleared for solo cases"}</span>
                {i.maintenance?.overdue && <span className="chip chip-warn">Maintenance overdue</span>}
                {i.maintenance?.flagged && <span className="chip chip-warn">Maintenance result to discuss</span>}
              </p>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
