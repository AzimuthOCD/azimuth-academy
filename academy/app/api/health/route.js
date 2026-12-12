import { NextResponse } from "next/server";
import { getDb } from "../../../lib/db.js";

// Open to uptime monitors. Reads nothing about anyone.
export async function GET() {
  try {
    getDb().prepare("SELECT 1").get();
    return NextResponse.json({ ok: true, db: "ok", llm: process.env.ANTHROPIC_API_KEY ? "live" : "mock" });
  } catch {
    return NextResponse.json({ ok: false, db: "error" }, { status: 503 });
  }
}
