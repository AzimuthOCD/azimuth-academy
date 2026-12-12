import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser, hasRole } from "../../../lib/auth.js";
import { nextStep, LearnError } from "../../../lib/learn.js";
import { rehearsalOffer } from "../../../lib/rehearsal.js";
import StepView from "./StepView.js";

export const dynamic = "force-dynamic";

export default async function ModulePage({ params }) {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (!hasRole(user, "intern")) redirect("/");
  const { n } = await params;
  let step;
  try {
    step = nextStep(user.id, n);
  } catch (e) {
    if (!(e instanceof LearnError)) throw e;
    return (
      <main>
        <div className="card">
          <h1>Module {Number(n) || ""}</h1>
          <p>{e.message}</p>
          <p><Link href="/learn">Back to your training</Link></p>
        </div>
      </main>
    );
  }
  return (
    <main>
      <p className="small"><Link href="/learn">Your training</Link></p>
      <h1>Module {step.module.number}: {step.module.title}</h1>
      {/* Keyed by the step so each new step starts with a clean screen. */}
      <StepView key={stepKey(step)} step={step} offer={step.kind === "awaiting_rehearsal" ? rehearsalOffer(user.id, step.module.number) : null} />
    </main>
  );
}

function stepKey(s) {
  return `${s.kind}-${s.item?.id ?? s.chunk?.id ?? ""}`;
}
