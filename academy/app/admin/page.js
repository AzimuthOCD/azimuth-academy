import { redirect } from "next/navigation";
import { currentUser, hasRole } from "../../lib/auth.js";
import { listUsers } from "../../lib/users.js";
import { roleLabel as label } from "../../lib/copy.js";
import { internAssignments } from "../../lib/supervision.js";
import InviteForm from "./InviteForm.js";
import Assignments from "./Assignments.js";

export const dynamic = "force-dynamic";

// proxy.js keeps non-admins off this page using the cookie. This check reads
// the role from the database, which is the one that decides.
export default async function Admin() {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (!hasRole(user, "admin")) redirect("/");
  const users = listUsers();
  const assign = internAssignments();

  return (
    <main>
      <h1>Admin</h1>
      <div className="card">
        <h2>Invite someone</h2>
        <p className="muted small">Outside accounts can sign in only after an invite. Program supervisors see only the interns assigned to them.</p>
        <InviteForm />
      </div>
      <div className="card">
        <h2>Interns and their supervisors</h2>
        <p className="muted small">A program supervisor sees only the interns assigned here and signs their final competency. Either assigned site supervisor can co-sign.</p>
        <Assignments {...assign} />
      </div>
      <div className="card">
        <h2>People</h2>
        <table>
          <thead><tr><th>Person</th><th>Roles</th><th>Status</th></tr></thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td>{u.display_name ? <>{u.display_name}<br /><span className="muted small">{u.email}</span></> : u.email}</td>
                <td>{u.roles.length ? u.roles.map((r) => <span key={r} className="chip">{label(r)}</span>) : <span className="muted small">No role yet</span>}</td>
                <td>{u.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
