// ============================================================
// /api/tools/voice — proxy to the VoiceStudio service on Railway's private network.
// The API key never reaches the browser. One job at a time (CPU-only, ~5 GB RAM when loaded).
//   GET  -> { ok, configured }   health of the service
//   POST -> { input, voice?, speed?, format? } returns audio bytes
// ============================================================
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const BASE = () => (process.env.VOICESTUDIO_URL || "").replace(/\/$/, "");
const KEY = () => process.env.VOICESTUDIO_API_KEY || "";
const FORMATS = ["mp3", "wav", "opus", "aac", "flac"];
let busy = false;

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!BASE() || !KEY()) return NextResponse.json({ ok: false, configured: false });
  try {
    const r = await fetch(`${BASE()}/health`, { signal: AbortSignal.timeout(5000), cache: "no-store" });
    return NextResponse.json({ ok: r.ok, configured: true });
  } catch {
    return NextResponse.json({ ok: false, configured: true });
  }
}

export async function POST(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!BASE() || !KEY()) return NextResponse.json({ error: "Voice Studio is not configured" }, { status: 503 });

  const body = await request.json().catch(() => ({}));
  const input = String(body.input || "").trim().slice(0, 4096);
  if (!input) return NextResponse.json({ error: "Type some text first" }, { status: 400 });
  const format = FORMATS.includes(body.format) ? body.format : "mp3";
  const speed = Math.min(4, Math.max(0.25, Number(body.speed) || 1));
  const voice = String(body.voice || "default").slice(0, 80);

  if (busy) return NextResponse.json({ error: "Voice Studio is busy with another job. Try again in a moment." }, { status: 429 });
  busy = true;
  try {
    const r = await fetch(`${BASE()}/v1/audio/speech`, {
      method: "POST",
      headers: { Authorization: `Bearer ${KEY()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "tts-1", voice, input, response_format: format, speed }),
      signal: AbortSignal.timeout(280000),
    });
    if (!r.ok) {
      console.error("[VOICE] upstream", r.status, (await r.text()).slice(0, 300));
      return NextResponse.json({ error: "Voice Studio could not generate that" }, { status: 502 });
    }
    return new Response(r.body, { headers: { "Content-Type": r.headers.get("content-type") || "audio/mpeg", "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[VOICE] failed:", err);
    return NextResponse.json({ error: "Voice Studio is not reachable (it may still be starting)" }, { status: 502 });
  } finally {
    busy = false;
  }
}
