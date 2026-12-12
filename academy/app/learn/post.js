// Client helper for /api/learn/*. Throws the server's message on failure so
// the screen can show it.
export async function post(path, body) {
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "That didn't go through. Try again.");
  return j;
}
