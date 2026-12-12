"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

// Upload of the deck's plain-text export. Only the 15 BTTI slides are kept,
// server side, for paraphrasing; see lib/sources.js. A file input, not a
// free-text field: nobody types case content here.
export default function SourceUpload({ status }) {
  const router = useRouter();
  const [file, setFile] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  async function upload(e) {
    e.preventDefault();
    if (!file) return;
    setMsg(null);
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const r = await fetch("/api/review/sources", { method: "POST", body: fd });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return setMsg({ kind: "error", text: j.error || "Upload failed." });
      setMsg({
        kind: "ok",
        text: j.matchesCurriculum
          ? `Stored the ${j.stored} BTTI slides. Chunk text can now be drafted for them.`
          : `Stored the ${j.stored} BTTI slides, but this export differs from the one the curriculum was built from. If the deck changed, the curriculum needs re-ingesting too.`,
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <h2>BTTI source slides</h2>
      <p className="small muted">
        Fifteen slides summarize IOCDF BTTI material. Claude needs their text to write original paraphrases. Upload the deck&apos;s plain-text export (Google Slides: File, Download, Plain text). Only those 15 slides are kept, on the server. They&apos;re never shown in the app, and any paraphrase that copies 8 or more words in a row is dropped.
      </p>
      <p className="small">
        {status.slides
          ? `Uploaded ${status.uploadedAt} UTC (${status.slides} slides)${status.matchesCurriculum === false ? ", from a different export than the curriculum" : ""}.`
          : "Not uploaded yet. BTTI chunks are skipped until it is."}
      </p>
      {msg && <div className={`alert ${msg.kind === "ok" ? "alert-ok" : "alert-error"}`} role="status">{msg.text}</div>}
      <form onSubmit={upload} className="actions">
        <input type="file" accept=".txt,text/plain" aria-label="Deck text export" onChange={(e) => setFile(e.target.files?.[0] || null)} />
        <button className="btn btn-secondary" type="submit" disabled={!file || busy}>{busy ? "Uploading..." : "Upload"}</button>
      </form>
    </div>
  );
}
