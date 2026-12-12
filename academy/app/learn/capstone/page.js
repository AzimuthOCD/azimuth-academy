import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser, hasRole } from "../../../lib/auth.js";
import { capstoneView } from "../../../lib/capstone.js";
import Capstone from "./Capstone.js";

export const dynamic = "force-dynamic";

export default async function CapstonePage() {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (!hasRole(user, "intern")) redirect("/");
  const view = capstoneView(user.id);

  return (
    <main>
      <p className="small"><Link href="/learn">Your training</Link></p>
      <h1>Capstone</h1>
      <p className="muted">
        One client, start to finish: an assessment, a written formulation, building the hierarchy, the first exposure, and relapse prevention.
        Each session is scored on that skill&apos;s rubric and passes the same way your module rehearsals did. A session that doesn&apos;t pass can be redone on its own.
        After the capstone, your program supervisor runs a live roleplay with you before their final signoff.
      </p>
      {!view.open ? (
        <div className="card"><p>The capstone opens once modules 1 to {view.afterModule} are passed.</p></div>
      ) : !view.ready && !view.capstone ? (
        <div className="card"><p>The capstone is still being reviewed. Check back soon.</p></div>
      ) : (
        <Capstone view={view} />
      )}
    </main>
  );
}
