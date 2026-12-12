import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser, hasRole } from "../../../lib/auth.js";
import { maintenanceView } from "../../../lib/maintenance.js";
import { day } from "../../../lib/when.js";
import MonthlyButton from "./MonthlyButton.js";

export const dynamic = "force-dynamic";

const SET_STATE = { upcoming: "Opens later", open: "Ready", in_progress: "Started", done: "Done", stopped: "Paused" };
const MONTH_STATE = { open: "Ready", in_progress: "In progress", done: "Done", missed: "Not done", stopped: "Paused" };
const pct = (x) => `${Math.round(x * 100)}%`;

export default async function Maintenance() {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (!hasRole(user, "intern")) redirect("/");
  const v = maintenanceView(user.id);

  return (
    <main>
      <p className="small"><Link href="/learn">Your training</Link></p>
      <h1>Maintenance</h1>
      {!v ? (
        <div className="card"><p>Maintenance starts after your program supervisor&apos;s final signoff.</p></div>
      ) : (
        <>
          <p className="muted">
            Keeping skills sharp after your final signoff on {day(v.startedAt)}. Three review sets, at about 1, 2 and 3 months, plus one rehearsal a month on a kind of case you haven&apos;t practiced much. Your daily review keeps going too.
          </p>
          {!v.active && <div className="alert alert-warn" role="status">Your training isn&apos;t active right now, so nothing new comes due.</div>}
          <div className="card">
            <h2>This month&apos;s rehearsal</h2>
            <p>Month {v.thisMonth.month}: {v.thisMonth.skillLabel}. {MONTH_STATE[v.thisMonth.state]}.</p>
            {v.thisMonth.graded ? (
              <p className="small">
                Average {v.thisMonth.graded.mean.toFixed(1)} of 4{v.thisMonth.graded.passed ? "." : ". Talk it through with your supervisor."}{" "}
                <Link href={`/rehearse/${v.thisMonth.graded.id}`}>Feedback</Link>. The next one opens {day(v.thisMonth.endsAt)}.
              </p>
            ) : v.active && (
              v.thisMonth.ready
                ? <MonthlyButton label={v.thisMonth.current ? "Continue the session" : v.thisMonth.sessions.length ? "Try again" : "Start the session"} />
                : <p className="small muted">This month&apos;s rehearsal is still being reviewed. Check back soon.</p>
            )}
            <p className="small muted">Due by {day(v.thisMonth.endsAt)}. Each month practices the next skill in turn.</p>
          </div>
          <div className="card">
            <h2>Review sets</h2>
            <ol className="modules">
              {v.sets.map((s) => (
                <li key={s.number} className={s.open ? "" : "dim"}>
                  <div className="mod-row">
                    <span className="mod-num">{s.number}</span>
                    <span>
                      <strong>About {s.day / 30} month{s.day === 30 ? "" : "s"}</strong>
                      <span className="small muted block">
                        {s.done ? `Done ${day(s.completedAt)}: ${pct(s.score)}` : s.open ? SET_STATE[s.state] : `Opens ${day(s.opensAt)}`}
                      </span>
                    </span>
                  </div>
                  {s.open && !s.done && v.active && <p><Link className="btn" href={`/learn/maintenance/review/${s.number}`}>{s.state === "in_progress" ? "Continue" : "Start"} set {s.number}</Link></p>}
                </li>
              ))}
            </ol>
          </div>
          {v.months.length > 1 && (
            <div className="card">
              <h2>Earlier months</h2>
              <ul className="small">
                {v.months.slice(0, -1).reverse().map((m) => (
                  <li key={m.month}>
                    Month {m.month}, {m.skillLabel}: {m.graded ? <>{m.graded.mean.toFixed(1)} of 4 (<Link href={`/rehearse/${m.graded.id}`}>feedback</Link>)</> : MONTH_STATE[m.state].toLowerCase()}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </main>
  );
}
