import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser, hasRole } from "../../../../../lib/auth.js";
import ReviewSet from "./ReviewSet.js";

export const dynamic = "force-dynamic";

export default async function ReviewSetPage({ params }) {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (!hasRole(user, "intern")) redirect("/");
  const { n } = await params;
  return (
    <main>
      <p className="small"><Link href="/learn/maintenance">Maintenance</Link></p>
      <h1>Review set {Number(n) || ""}</h1>
      <ReviewSet set={Number(n)} />
    </main>
  );
}
