import { learnRoute } from "../../../../lib/learn-route.js";
import { markRead, answerStep, LearnError } from "../../../../lib/learn.js";

// One step of a module: mark a section read, or answer the pretest or
// retrieval question the intern is on.
export async function POST(request) {
  return learnRoute(request, (user, body) => {
    if (body.action === "read") return { next: markRead(user.id, body.chunk) };
    if (body.action === "answer") return answerStep(user.id, body.item, body.choice);
    throw new LearnError("Unknown action");
  });
}
