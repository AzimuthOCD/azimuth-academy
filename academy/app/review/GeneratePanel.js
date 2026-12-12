"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

const STATUS = { queued: "Waiting to start", running: "Drafting", done: "Done", failed: "Failed", interrupted: "Stopped (server restarted)" };
const REASON = {
  framing: "tripped the framing guard",
  identifier: "looked like an identifier",
  verbatim: "copied BTTI wording",
  store: "couldn't be stored",
};

function describe(entry, labels) {
  const parts = [`${labels[entry.task] || entry.task}: ${entry.made} drafted`];
  if (entry.dropped) {
    const why = Object.entries(entry.reasons || {}).map(([k, n]) => `${n} ${REASON[k] || "incomplete"}`).join(", ");
    parts.push(`${entry.dropped} dropped (${why})`);
  }
  return parts.join(", ");
}

export default function GeneratePanel({ moduleNumber, available, labels, initialJobs, live }) {
  const router = useRouter();
  const [picked, setPicked] = useState(() => new Set(available));
  const [jobs, setJobs] = useState(initialJobs);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const active = jobs.some((j) => j.status === "queued" || j.status === "running");

  useEffect(() => {
    if (!active) return undefined;
    const t = setInterval(async () => {
      const r = await fetch(`/api/review/generate?module=${moduleNumber}`);
      if (!r.ok) return;
      const j = await r.json();
      setJobs(j.jobs);
      if (!j.jobs.some((x) => x.status === "queued" || x.status === "running")) router.refresh();
    }, 4000);
    return () => clearInterval(t);
  }, [active, moduleNumber, router]);

  function toggle(t) {
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(t)) n.delete(t);
      else n.add(t);
      return n;
    });
  }

  async function start() {
    setMsg(null);
    setBusy(true);
    try {
      const r = await fetch("/api/review/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ module: moduleNumber, tasks: [...picked] }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return setMsg(j.error || "That didn't start.");
      const list = await (await fetch(`/api/review/generate?module=${moduleNumber}`)).json();
      setJobs(list.jobs);
      // A short job can finish before this fetch returns, so the poller never
      // starts. Refresh now so the queue shows what it drafted.
      if (!list.jobs.some((x) => x.status === "queued" || x.status === "running")) router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <h2>Draft with Claude</h2>
      <p className="muted small">
        Everything drafted lands here as waiting for review. Items that fail the framing guard, the identifier screen or the BTTI copy check are dropped before you see them.
        {live ? "" : " No API key is set, so drafts are placeholders."}
      </p>
      {msg && <div className="alert alert-error" role="status">{msg}</div>}
      <fieldset className="checks" disabled={active || busy}>
        <legend className="small">Module {moduleNumber}</legend>
        {available.map((t) => (
          <label key={t} className="check">
            <input type="checkbox" checked={picked.has(t)} onChange={() => toggle(t)} />
            <span>{labels[t]}</span>
          </label>
        ))}
      </fieldset>
      <p className="small muted">Chunk text runs first, so questions are written from it. Anything already drafted is skipped.</p>
      <button className="btn" onClick={start} disabled={active || busy || picked.size === 0}>
        {active ? "Drafting..." : busy ? "Starting..." : "Draft"}
      </button>

      {jobs.length ? (
        <ul className="jobs small">
          {jobs.map((j) => (
            <li key={j.id}>
              <strong>{STATUS[j.status]}</strong> · started {j.created_at} UTC
              {j.input_tokens || j.output_tokens ? ` · ${Math.round(j.input_tokens / 1000)}k in, ${Math.round(j.output_tokens / 1000)}k out` : ""}
              {j.error ? <div className="error-text">{j.error}</div> : null}
              <ul>
                {j.log.map((e, i) => (
                  <li key={i}>
                    {describe(e, labels)}
                    {e.skipped?.length ? <div className="muted">Skipped: {[...new Set(e.skipped)].join("; ")}</div> : null}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
