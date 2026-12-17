import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser, hasRole } from "../../lib/auth.js";
import { listQueue, queueCounts, TYPES, TYPE_LABELS, STATUSES } from "../../lib/content.js";
import { tasksFor, jobsFor, TASK_LABELS } from "../../lib/generate.js";
import { sourceStatus } from "../../lib/sources.js";
import GeneratePanel from "./GeneratePanel.js";
import SourceUpload from "./SourceUpload.js";

export const dynamic = "force-dynamic";

const STATUS_LABELS = { draft: "Waiting", approved: "Approved", rejected: "Rejected", retired: "Retired", all: "All" };

// Builds a filter link that keeps the other filters.
function href(current, change) {
  const q = new URLSearchParams();
  const next = { ...current, ...change };
  for (const [k, v] of Object.entries(next)) if (v) q.set(k, v);
  const s = q.toString();
  return s ? `/review?${s}` : "/review";
}

export default async function ReviewQueue({ searchParams }) {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (!hasRole(user, "site_supervisor")) redirect("/");

  const sp = await searchParams;
  const status = STATUSES.includes(sp.status) || sp.status === "all" ? sp.status : "draft";
  const type = TYPES.includes(sp.type) ? sp.type : "";
  const mod = /^([1-9]|10)$/.test(sp.module || "") ? sp.module : "";
  const current = { status: status === "draft" ? "" : status, type, module: mod };

  const rows = listQueue({ status, type, moduleNumber: mod });
  const counts = queueCounts();
  const waiting = (n) => counts.filter((c) => c.status === "draft" && (n == null || c.module_number === n)).reduce((a, c) => a + c.n, 0);
  const approved = (n) => counts.filter((c) => c.status === "approved" && c.module_number === n).reduce((a, c) => a + c.n, 0);

  return (
    <main className="wide">
      <h1>Review queue</h1>
      <p className="muted">Nothing here reaches an intern until you approve it. {waiting(null)} waiting.{!mod ? " Pick a module to draft content for it." : ""}</p>
      <p className="small"><Link href="/review/eval">Score the grader eval transcripts</Link> · <Link href={href(current, { type: "attitudes_item", module: "" })}>Attitudes check statements</Link></p>

      <div className="card">
        <h2>By module</h2>
        <div className="module-grid">
          <Link className={`module-tile ${!mod ? "active" : ""}`} href={href(current, { module: "" })}>
            <span className="tile-n">All</span>
            <span className="small muted">{waiting(null)} waiting</span>
          </Link>
          {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
            <Link key={n} className={`module-tile ${mod === String(n) ? "active" : ""}`} href={href(current, { module: String(n) })}>
              <span className="tile-n">{n}</span>
              <span className="small muted">{waiting(n)} waiting · {approved(n)} approved</span>
            </Link>
          ))}
        </div>
      </div>

      {mod ? (
        <GeneratePanel
          key={mod}
          moduleNumber={Number(mod)}
          available={tasksFor(Number(mod))}
          labels={TASK_LABELS}
          initialJobs={jobsFor(Number(mod), 5)}
          live={Boolean(process.env.ANTHROPIC_API_KEY)}
        />
      ) : (
        <SourceUpload status={sourceStatus()} />
      )}

      <nav className="filters" aria-label="Filter by status">
        {["draft", "approved", "rejected", "retired", "all"].map((s) => (
          <Link key={s} className={`chip ${status === s ? "chip-on" : ""}`} href={href(current, { status: s === "draft" ? "" : s })}>{STATUS_LABELS[s]}</Link>
        ))}
      </nav>
      <nav className="filters" aria-label="Filter by type">
        <Link className={`chip ${!type ? "chip-on" : ""}`} href={href(current, { type: "" })}>Every type</Link>
        {TYPES.map((t) => (
          <Link key={t} className={`chip ${type === t ? "chip-on" : ""}`} href={href(current, { type: t })}>{TYPE_LABELS[t]}</Link>
        ))}
      </nav>

      <div className="card">
        {rows.length === 0 ? (
          <p className="muted">Nothing matches these filters.</p>
        ) : (
          <ul className="queue">
            {rows.map((r) => (
              <li key={r.id}>
                <Link href={`/review/${r.id}${type ? `?type=${type}` : ""}`} className="queue-row">
                  <span className="queue-meta small">
                    <span className="chip">{r.module_number ? `M${r.module_number}` : r.type === "attitudes_item" ? "Attitudes" : "No module"}</span>
                    <span className="chip">{TYPE_LABELS[r.type]}</span>
                    {r.btti_derived ? <span className="chip chip-warn">BTTI</span> : null}
                    {r.supersedes_id ? <span className="chip">Revision v{r.version}</span> : null}
                    {status === "all" ? <span className="chip">{STATUS_LABELS[r.status]}</span> : null}
                  </span>
                  <span className="queue-title">{r.summary || <em className="muted">Untitled</em>}</span>
                  {r.slide_refs ? <span className="small muted">Slide {r.slide_refs}</span> : null}
                </Link>
              </li>
            ))}
          </ul>
        )}
        {rows.length === 500 ? <p className="small muted">Showing the first 500. Filter by module to see the rest.</p> : null}
      </div>
    </main>
  );
}
