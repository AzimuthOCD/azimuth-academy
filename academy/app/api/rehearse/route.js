import { learnRoute } from "../../../lib/learn-route.js";
import { startRehearsal } from "../../../lib/rehearsal.js";

// Starts (or returns the running) rehearsal for a module. Interns only, via
// learnRoute; also listed in LEARN_ONLY in proxy.js.
export async function POST(request) {
  return learnRoute(request, (user, body) => ({ id: startRehearsal(user.id, body.module) }));
}
