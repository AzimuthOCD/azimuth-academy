import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { currentUser, hasRole } from "../../../lib/auth.js";
import { getContent, history, approvalBlockers, nextDraft, prevDraft, TYPES, TYPE_LABELS } from "../../../lib/content.js";
import ContentPreview from "../ContentPreview.js";
import ReviewActions from "./ReviewActions.js";

export const dynamic = "force-dynamic";

const STATUS_LABELS = { draft: "Waiting for review", approved: "Approved", rejected: "Rejected", retired: "Retired" };

export default async function ReviewItem({ params, searchParams }) {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (!hasRole(user, "site_supervisor")) redirect("/");
  const { id } = await params;
  if (!/^\d+$/.test(id)) notFound();
  const item = getContent(id);
  if (!item) notFound();

  const blockers = item.status === "draft" ? approvalBlockers(item) : [];
  const h = history(item.id);
  // The queue's type filter rides along in ?type=, so Next stays in it.
  const sp = await searchParams;
  const type = TYPES.includes(sp.type) ? sp.type : "";
  const qs = type ? `?type=${type}` : "";
  const next = nextDraft(item, { type });
  const prev = prevDraft(item, { type });
  const group = item.module_number ? `module ${item.module_number}` : "this group";
  const label = type ? TYPE_LABELS[type].toLowerCase() : "item";
  const noun = (n) => (n === 1 ? label : label.endsWith("why") ? `${label} items` : `${label}s`);

  return (
    <main className="wide">
      <nav className="review-nav small" aria-label="Review navigation">
        <Link href={`/review?module=${item.module_number ?? ""}${type ? `&type=${type}` : ""}`}>Back to the queue</Link>
        {next ? (
          <span className="review-steps">
            <Link className="btn btn-secondary" href={`/review/${prev.id}${qs}`} aria-label="Previous waiting item">Previous</Link>
            <Link className="btn" href={`/review/${next.id}${qs}`} aria-label="Next waiting item">Next</Link>
          </span>
        ) : (
          <span className="muted">No other {noun(2)} waiting in {group}</span>
        )}
      </nav>
      <h1>{TYPE_LABELS[item.type]} #{item.id}</h1>
      <p className="queue-meta">
        <span className="chip">{item.module_number ? `Module ${item.module_number}: ${item.module_title}` : item.type === "attitudes_item" ? "Attitudes check" : "No module"}</span>
        <span className={`chip ${item.status === "approved" ? "chip-on" : ""}`}>{STATUS_LABELS[item.status]}</span>
        {item.version > 1 ? <span className="chip">Version {item.version}</span> : null}
        {item.btti_derived ? <span className="chip chip-warn">BTTI derived</span> : null}
      </p>

      <div className="card preview">
        <ContentPreview type={item.type} p={item.payload} />
        {item.citation ? <p className="small muted citation">Source: {item.citation}</p> : null}
        {item.payload.source_citations?.length ? (
          <p className="small muted citation">Cites: {item.payload.source_citations.join("; ")}</p>
        ) : null}
      </div>

      {item.status === "draft" ? (
        blockers.length ? (
          <div className="alert alert-error" role="status">
            <strong>Not ready to approve.</strong>
            <ul>{blockers.map((b, i) => <li key={i}>{b}</li>)}</ul>
          </div>
        ) : (
          <div className="alert alert-ok" role="status">Complete, passes the framing guard and the identifier screen. Ready for your decision.</div>
        )
      ) : null}

      {item.review_note ? <p className="small"><strong>Review note:</strong> {item.review_note}</p> : null}

      {next ? <p className="small muted">{next.left} other {noun(next.left)} waiting in {group}.</p> : null}

      <ReviewActions qs={qs} id={item.id} status={item.status} type={item.type} payload={item.payload} canApprove={blockers.length === 0} />

      <div className="card">
        <h2>Provenance</h2>
        <table>
          <tbody>
            <tr><th>Slides</th><td>{item.slide_refs || "None"}</td></tr>
            <tr><th>Made by</th><td>{item.generated_by || "Unknown"}</td></tr>
            <tr><th>Created</th><td>{item.created_at} UTC</td></tr>
            {item.reviewed_at ? <tr><th>Reviewed</th><td>{item.reviewed_at} UTC by {item.reviewer_name || item.reviewer_email}</td></tr> : null}
          </tbody>
        </table>
        {h.earlier.length || h.later.length ? (
          <>
            <h3>Versions</h3>
            <ul className="small">
              {h.earlier.map((r) => <li key={r.id}><Link href={`/review/${r.id}`}>#{r.id}</Link> v{r.version}, {r.status}</li>)}
              <li>#{item.id} v{item.version}, {item.status} (this one)</li>
              {h.later.map((r) => <li key={r.id}><Link href={`/review/${r.id}`}>#{r.id}</Link> v{r.version}, {r.status}</li>)}
            </ul>
          </>
        ) : null}
        {h.events.length ? (
          <>
            <h3>History</h3>
            <ul className="small">
              {h.events.map((e, i) => <li key={i}>{e.ts} UTC · {e.action.replace("content_", "")} · {e.actor}</li>)}
            </ul>
          </>
        ) : null}
      </div>
    </main>
  );
}
