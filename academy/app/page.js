import { redirect } from "next/navigation";
import { currentUser, hasRole } from "../lib/auth.js";
import { roleLabel } from "../lib/copy.js";

export const dynamic = "force-dynamic";


// Home. For now this tells each person what they are signed in as and where
// their area is. The learner flow (PR 4) and the supervisor dashboard (PR 6)
// replace the placeholders.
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

  return (
    <main>
      <h1>Welcome, {first}</h1>
      <p className="muted">
        {user.roles.map((r) => (
          <span key={r} className="chip">{roleLabel(r)}</span>
        ))}
      </p>
      {hasRole(user, "intern") && (
        <div className="card">
          <h2>Your training</h2>
          <p className="muted">Modules, daily review, and rehearsals will appear here once the curriculum is approved.</p>
        </div>
      )}
      {hasRole(user, "program_supervisor", "site_supervisor", "admin") && (
        <div className="card">
          <h2>Supervision</h2>
          <p className="muted">Intern progress, rehearsal transcripts, and signoff will appear here.</p>
        </div>
      )}
      {hasRole(user, "admin") && (
        <div className="card">
          <h2>Admin</h2>
          <p><a href="/admin">Invite people and manage roles</a></p>
        </div>
      )}
      <p className="small muted">This app supports supervision. It isn&apos;t supervision. Final competency signoff belongs to each intern&apos;s program supervisor.</p>
    </main>
  );
}
