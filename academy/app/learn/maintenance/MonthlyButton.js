"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { post } from "../post.js";

export default function MonthlyButton({ label }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function go() {
    setBusy(true);
    setError(null);
    try {
      const r = await post("/api/learn/maintenance", { action: "rehearse" });
      router.push(`/rehearse/${r.id}`);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <>
      <p><button type="button" className="btn" disabled={busy} onClick={go}>{label}</button></p>
      {error && <p className="error-text" role="alert">{error}</p>}
    </>
  );
}
