import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser, hasRole } from "../../../lib/auth.js";
import { attitudesForm } from "../../../lib/attitudes.js";
import AttitudesForm from "./AttitudesForm.js";

export const dynamic = "force-dynamic";

export default async function Attitudes() {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (!hasRole(user, "intern")) redirect("/");
  const form = attitudesForm(user.id);

  return (
    <main>
      <p className="small"><Link href="/learn">Your training</Link></p>
      <h1>Beliefs about exposure</h1>
      {!form.due ? (
        <div className="card">
          <p>There&apos;s no check due right now. Thanks.</p>
          <p><Link className="btn" href="/learn">Back to your training</Link></p>
        </div>
      ) : (
        <>
          <p className="muted">
            How much do you agree with each statement right now? There are no right answers, and you won&apos;t get a score.
            You&apos;ll answer the same statements again later in training, and your supervisors see how your answers change, to talk it through with you.
          </p>
          <AttitudesForm timepoint={form.due.timepoint} items={form.items} scale={form.scale} />
        </>
      )}
      <p className="small muted">An original Azimuth questionnaire. It stands in for the published Therapist Beliefs about Exposure Scale.</p>
    </main>
  );
}
