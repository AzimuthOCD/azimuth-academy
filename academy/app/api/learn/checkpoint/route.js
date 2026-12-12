import { learnRoute } from "../../../../lib/learn-route.js";
import { submitCheckpoint } from "../../../../lib/learn.js";

export async function POST(request) {
  return learnRoute(request, (user, body) => submitCheckpoint(user.id, body.module, body.answers));
}
