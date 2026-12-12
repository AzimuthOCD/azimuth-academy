import { NextResponse } from "next/server";
import { issueMagicToken } from "../../../../lib/users.js";
import { sendMagicLink } from "../../../../lib/email.js";
import { appUrl } from "../../../../lib/google.js";

// Request a magic link. The response is IDENTICAL whether or not the email is
// invited, rate limited, or disabled, so this endpoint cannot be used to find
// out who is in the program.
const SAME_ANSWER = { ok: true, message: "If that email has been invited, a sign-in link is on its way. It expires in 15 minutes." };

export async function POST(request) {
  let email = "";
  try {
    ({ email } = await request.json());
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  const issued = issueMagicToken(email);
  if (issued) {
    const url = `${appUrl()}/api/auth/magic/verify?token=${encodeURIComponent(issued.token)}`;
    try {
      await sendMagicLink({ to: issued.user.email, url });
    } catch (e) {
      console.error(`[magic] send failed: ${e.message}`);
    }
  }
  return NextResponse.json(SAME_ANSWER);
}
