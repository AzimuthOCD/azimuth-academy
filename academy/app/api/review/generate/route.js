import { NextResponse } from "next/server";
import { requireRole } from "../../../../lib/auth.js";
import { createJob, jobsFor } from "../../../../lib/generate.js";

// Drafting with Claude. Site supervisors only (REVIEW_ONLY in proxy.js, and
// requireRole here, which reads the row). The POST returns as soon as the job
// is queued; the review page polls the GET.
export async function GET(request) {
  const { response } = await requireRole("site_supervisor");
  if (response) return response;
  const m = new URL(request.url).searchParams.get("module");
  const moduleNumber = /^([1-9]|10)$/.test(m || "") ? Number(m) : null;
  return NextResponse.json({ jobs: jobsFor(moduleNumber) });
}

export async function POST(request) {
  const { user, response } = await requireRole("site_supervisor");
  if (response) return response;
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  if (!/^([1-9]|10)$/.test(String(body?.module)) || !Array.isArray(body?.tasks)) {
    return NextResponse.json({ error: "Pick a module and at least one thing to draft." }, { status: 400 });
  }
  try {
    const id = createJob({ moduleNumber: Number(body.module), tasks: body.tasks.map(String), userId: user.id });
    return NextResponse.json({ ok: true, job: id });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 400 });
  }
}
