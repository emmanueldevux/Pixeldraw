// ============================================================
// /api/tools/voice/models — admin-only. Lists VoiceStudio models and installs one by repo_id,
// over the private network (the wizard's pack installer refuses when disk is tight).
//   GET                      -> model list with install state
//   GET ?install=<repo_id>   -> starts installing that single model
//   GET ?cancel=<repo_id>    -> cancels it
// ============================================================
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/billing/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const BASE = () => (process.env.VOICESTUDIO_URL || "").replace(/\/$/, "");
const headers = () => ({ Authorization: `Bearer ${process.env.VOICESTUDIO_API_KEY || ""}`, "Content-Type": "application/json" });

export async function GET(request: Request) {
  if (!(await requireAdmin())) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  if (!BASE()) return NextResponse.json({ error: "VOICESTUDIO_URL is not set" }, { status: 503 });
  const q = new URL(request.url).searchParams;
  const install = q.get("install");
  const cancel = q.get("cancel");
  try {
    if (install || cancel) {
      const r = await fetch(`${BASE()}/models/install${cancel ? "/cancel" : ""}`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ repo_id: install || cancel }),
        signal: AbortSignal.timeout(50000),
      });
      return NextResponse.json({ status: r.status, body: await r.json().catch(() => null) });
    }
    const r = await fetch(`${BASE()}/models`, { headers: headers(), cache: "no-store", signal: AbortSignal.timeout(50000) });
    return NextResponse.json({ status: r.status, body: await r.json().catch(() => null) });
  } catch (err) {
    return NextResponse.json({ error: String(err).slice(0, 200) }, { status: 502 });
  }
}
