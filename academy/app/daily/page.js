import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser, hasRole } from "../../lib/auth.js";
import { nextReview } from "../../lib/learn.js";
import DailyQuestion from "./DailyQuestion.js";

export const dynamic = "force-dynamic";

export default async function Daily() {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (!hasRole(user, "intern")) redirect("/");
  const { item, left, total } = nextReview(user.id);

  return (
    <main>
      <p className="small"><Link href="/learn">Your training</Link></p>
      <h1>Daily review</h1>
      {item ? (
        <div className="card">
          <p className="eyebrow">Module {item.moduleNumber} · {left} left today{total > left ? ` (${total - left} more wait for tomorrow)` : ""}</p>
          <DailyQuestion key={item.id} item={item} />
        </div>
      ) : (
        <div className="card">
          <h2>Done for today</h2>
          <p>Nothing else is due. Each question comes back when you&apos;re likely to start forgetting it, which is when practice does the most good.</p>
          <p><Link className="btn" href="/learn">Back to your training</Link></p>
        </div>
      )}
    </main>
  );
}
