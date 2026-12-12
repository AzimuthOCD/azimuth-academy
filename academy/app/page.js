import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser, hasRole } from "../lib/auth.js";
import { roleLabel } from "../lib/copy.js";
import { queueCounts } from "../lib/content.js";
import { dueCount, overview } from "../lib/learn.js";
import { ownClearance } from "../lib/supervision.js";

export const dynamic = "force-dynamic";


// Home. For now this tells each person what they are signed in as and where
// their area is. The learner flow and the supervisor dashboard replace the
// placeholders in later PRs. Interns get their training card from lib/learn.js.
export default async function Home() {
  const user = await currentUser();
  if (!user) redirect("/login");
  const first = (user.display_name || user.email).split(" ")[0];

  if (!user.roles.length) {
    return (
      <main>
        <div className="card">
          <h1>You&apos;re signed in</h1>
          <p>Your account doesn&apos;t have a role yet. An admin will assign one, and then your training or supervision area will appear here.</p>
        </div>
      </main>
    );
  }

  const waiting = hasRole(user, "site_supervisor")
    ? queueCounts().filter((c) => c.status === "draft").reduce((a, c) => a + c.n, 0)
    : 0;

  return (
    <main>
      <h1>Welcome, {first}</h1>
      <p className="muted">
        {user.roles.map((r) => (
          <span key={r} className="chip">{roleLabel(r)}</span>
        ))}
      </p>
      {hasRole(user, "intern") && <InternCard userId={user.id} />}
      {hasRole(user, "program_supervisor", "site_supervisor", "admin") && (
        <div className="card">
          <h2>Supervision</h2>
          <p className="muted">Intern progress, rehearsal transcripts and signoffs.</p>
          <p><Link href="/supervise">Open supervision</Link></p>
        </div>
      )}
      {hasRole(user, "site_supervisor") && (
        <div className="card">
          <h2>Review queue</h2>
          <p className="muted">{waiting} item{waiting === 1 ? "" : "s"} waiting for your approval. Nothing reaches an intern until you approve it.</p>
          <p><Link href="/review">Open the review queue</Link></p>
        </div>
      )}
      {hasRole(user, "admin") && (
        <div className="card">
          <h2>Admin</h2>
          <p><Link href="/admin">Invite people and manage roles</Link></p>
        </div>
      )}
      <p className="small muted">This app supports supervision. It isn&apos;t supervision. Final competency signoff belongs to each intern&apos;s program supervisor.</p>
    </main>
  );
}

function InternCard({ userId }) {
  const due = dueCount(userId);
  const current = overview(userId).find((m) => m.state !== "locked" && m.state !== "passed");
  const c = ownClearance(userId);
  return (
    <div className="card">
      <h2>Your training</h2>
      <p className="muted">
        {current ? `You're on module ${current.number}: ${current.title}.` : "Modules open here once they're approved."}
        {due ? ` ${due} question${due === 1 ? "" : "s"} due for review.` : ""}
      </p>
      <p><Link className="btn" href="/learn">Open your training</Link></p>
      {c && (c.colead || c.final) && (
        <p className="small">
          {c.solo ? "You're cleared to carry ERP cases solo." : c.final ? "Your program supervisor has signed your competency; an Azimuth co-sign comes next." : "You're cleared to co-lead ERP sessions with a supervisor."}
        </p>
      )}
    </div>
  );
}
