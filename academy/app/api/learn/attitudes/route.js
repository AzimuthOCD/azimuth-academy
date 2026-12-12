import { NextResponse } from "next/server";
import { learnRoute } from "../../../../lib/learn-route.js";
import { submitAttitudes, AttitudesError } from "../../../../lib/attitudes.js";

// Interns only (learnRoute, and LEARN_ONLY in proxy.js). Ratings from 1 to 5
// and nothing else, so there's no free text to screen.
export async function POST(request) {
  try {
    return await learnRoute(request, (user, body) => submitAttitudes(user.id, body.timepoint, body.answers));
  } catch (e) {
    if (e instanceof AttitudesError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
