import { learnRoute } from "../../../../lib/learn-route.js";
import { LearnError } from "../../../../lib/learn.js";
import { openSet, submitSet, startMonthly } from "../../../../lib/maintenance.js";

// Maintenance after final signoff. Interns only (learnRoute, and LEARN_ONLY
// in proxy.js). Review answers are choices, not free text; the monthly
// rehearsal's turns go through /api/rehearse/[id], which screens them.
export async function POST(request) {
  return learnRoute(request, (user, body) => {
    switch (body.action) {
      case "open": return openSet(user.id, body.set);
      case "submit": return submitSet(user.id, body.set, body.answers);
      case "rehearse": return startMonthly(user.id);
      default: throw new LearnError("Unknown action");
    }
  });
}
