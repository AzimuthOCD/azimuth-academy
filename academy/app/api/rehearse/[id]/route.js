import { learnRoute } from "../../../../lib/learn-route.js";
import { LearnError } from "../../../../lib/learn.js";
import { sendTurn, pause, resume, endRehearsal } from "../../../../lib/rehearsal.js";

// One rehearsal: send a turn (screened in lib/rehearsal.js), pause, resume,
// or end and grade. Only the intern who owns it can reach it.
export async function POST(request, { params }) {
  const { id } = await params;
  return learnRoute(request, (user, body) => {
    switch (body.action) {
      case "turn": return sendTurn(user.id, id, body.text);
      case "pause": return pause(user.id, id);
      case "resume": return resume(user.id, id);
      case "end": return endRehearsal(user.id, id);
      default: throw new LearnError("Unknown action");
    }
  });
}
