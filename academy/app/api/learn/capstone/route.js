import { learnRoute } from "../../../../lib/learn-route.js";
import { LearnError } from "../../../../lib/learn.js";
import { startCapstone, startStage, submitFormulation } from "../../../../lib/capstone.js";

// The week 11 capstone. Interns only (learnRoute, and LEARN_ONLY in proxy.js).
// The formulation is free text and is screened in lib/capstone.js before it
// is stored; the sessions are rehearsals and go through /api/rehearse/[id].
export async function POST(request) {
  return learnRoute(request, (user, body) => {
    switch (body.action) {
      case "start": return startCapstone(user.id);
      case "stage": return startStage(user.id, body.stage);
      case "formulation": return submitFormulation(user.id, body.fields);
      default: throw new LearnError("Unknown action");
    }
  });
}
