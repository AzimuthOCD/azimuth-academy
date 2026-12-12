import { learnRoute } from "../../../../lib/learn-route.js";
import { answerReview } from "../../../../lib/learn.js";

export async function POST(request) {
  return learnRoute(request, (user, body) => answerReview(user.id, body.item, body.choice));
}
