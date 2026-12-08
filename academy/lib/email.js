// Outbound mail through Resend's HTTP API. One job today: magic links for
// invited outside users. No SDK dependency for a single POST.
//
// Without RESEND_API_KEY, development prints the link to the server console
// so sign-in can be tested offline. Production without a key refuses rather
// than silently dropping the email.
//
// Emails carry the sign-in link and nothing about anyone's training.

export async function sendMagicLink({ to, url }) {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM || "Azimuth ERP Academy <academy@azimuthocd.com>";
  const subject = "Your Azimuth ERP Academy sign-in link";
  const text =
    `Use this link to sign in to Azimuth ERP Academy. It works once and expires in 15 minutes.\n\n${url}\n\n` +
    `If you didn't ask for this, you can ignore this email.`;

  if (!key) {
    if (process.env.NODE_ENV === "production") throw new Error("RESEND_API_KEY is not set");
    console.log(`[email] dev mode, not sent. Magic link for ${to}: ${url}`);
    return { sent: false, dev: true };
  }

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject, text }),
  });
  if (!res.ok) {
    // Status only. The response body can echo the recipient.
    throw new Error(`Resend responded ${res.status}`);
  }
  return { sent: true };
}
