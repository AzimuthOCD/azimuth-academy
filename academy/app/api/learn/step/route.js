import { learnRoute } from "../../../../lib/learn-route.js";
import { markRead, answerStep, answerExplain, markWorkedRead, submitWorked, LearnError } from "../../../../lib/learn.js";

// One step of a module: mark a section or fully worked example read, answer
// the pretest or retrieval question the intern is on, or send free text for
// an explain why question or a faded example's blank steps.
export async function POST(request) {
  return learnRoute(request, (user, body) => {
    if (body.action === "read") return { next: markRead(user.id, body.chunk) };
    if (body.action === "answer") return answerStep(user.id, body.item, body.choice);
    if (body.action === "explain") return answerExplain(user.id, body.item, body.text);
    if (body.action === "worked_read") return { next: markWorkedRead(user.id, body.item) };
    if (body.action === "worked") return submitWorked(user.id, body.item, body.answers);
    throw new LearnError("Unknown action");
  });
}
