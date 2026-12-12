import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser, hasRole } from "../../../lib/auth.js";
import { rehearsalView } from "../../../lib/rehearsal.js";
import { LearnError } from "../../../lib/learn.js";
import Session from "./Session.js";

export const dynamic = "force-dynamic";

export default async function RehearsalPage({ params }) {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (!hasRole(user, "intern")) redirect("/");
  const { id } = await params;
  let view;
  try {
    view = rehearsalView(user.id, id);
  } catch (e) {
    if (!(e instanceof LearnError)) throw e;
    return <main><div className="card"><p>{e.message}</p><p><Link href="/learn">Back to your training</Link></p></div></main>;
  }
  return (
    <main>
      <p className="small"><Link href={view.back.href}>{view.capstone ? "Capstone" : view.maintenance ? "Maintenance" : `Module ${view.module}`}</Link></p>
      <h1>{view.capstone ? "Capstone" : view.maintenance ? "Monthly rehearsal" : "Rehearsal"}: {view.skillLabel}</h1>
      <Session initial={view} />
    </main>
  );
}
