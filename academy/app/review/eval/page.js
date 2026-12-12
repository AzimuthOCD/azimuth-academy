import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser, hasRole } from "../../../lib/auth.js";
import { loadEvalSet, WITHIN, TARGET } from "../../../lib/eval.js";
import { SKILL_LABELS } from "../../../lib/skills.js";
import EvalScorer from "./EvalScorer.js";

export const dynamic = "force-dynamic";

// Blind scoring for the grader eval. The grader's scores never reach this
// page (they aren't stored anywhere the app reads), so a supervisor scores
// each transcript without seeing what Claude thought. Scores stay in this
// browser until exported; the export is committed to eval/scores/.
export default async function EvalPage() {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (!hasRole(user, "site_supervisor")) redirect("/");

  const { transcripts } = loadEvalSet();
  const set = transcripts.filter((t) => t.rubric).map((t) => ({
    id: t.id, skill: t.skill, skillLabel: SKILL_LABELS[t.skill],
    vignette: t.vignette, turns: t.turns,
    rubric: { title: t.rubric.title, items: t.rubric.items },
  }));

  return (
    <main className="wide">
      <p className="small"><Link href="/review">Back to the queue</Link></p>
      <h1>Grader eval scoring</h1>
      <p className="muted">
        Score each practice transcript on its rubric, the way you would in supervision. Claude grades the same
        transcripts separately, and the eval passes when Claude is within {WITHIN} point of you on every item
        for at least {Math.round(TARGET * 100)}% of them. You won&apos;t see Claude&apos;s scores here.
      </p>
      <EvalScorer set={set} scorer={user.email.split("@")[0]} />
    </main>
  );
}
