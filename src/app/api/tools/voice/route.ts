// ============================================================
// /api/tools/voice — background-job proxy to the VoiceStudio service (Railway private network).
// The API key never reaches the browser. One job at a time (CPU-only, ~5 GB RAM when loaded).
//   GET            -> { ok, configured }                health of the service
//   POST           -> { input, voice?, speed?, format? } starts a job, returns { id }
//   GET ?job=ID    -> { status:"running" } | { status:"error", error } | audio bytes when done
// Jobs live in memory (a redeploy loses them; the page shows a clear message).
// ============================================================
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const BASE = () => (process.env.VOICESTUDIO_URL || "").replace(/\/$/, "");
const KEY = () => process.env.VOICESTUDIO_API_KEY || "";
const FORMATS = ["mp3", "wav", "opus", "aac", "flac"];
const UPSTREAM_TIMEOUT = 20 * 60 * 1000; // 20 min, far above the usual 5-7
const KEEP_MS = 30 * 60 * 1000;

type Job = {
  user: string;
  status: "running" | "done" | "error";
  error?: string;
  audio?: Buffer;
  type?: string;
  created: number;
};
const jobs = new Map<string, Job>();
let running = false;

function sweep() {
  const now = Date.now();
  jobs.forEach((j, id) => { if (now - j.created > KEEP_MS) jobs.delete(id); });
}

function userId(session: any): string {
  return String(session?.user?.id || session?.user?.email || "");
}

async function run(id: string, payload: Record<string, unknown>) {
  const job = jobs.get(id)!;
  try {
    const r = await fetch(`${BASE()}/v1/audio/speech`, {
      method: "POST",
      headers: { Authorization: `Bearer ${KEY()}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT),
    });
    if (!r.ok) {
      console.error("[VOICE] upstream", r.status, (await r.text()).slice(0, 300));
      job.status = "error";
      job.error = "Voice Studio could not generate that";
      return;
    }
    job.audio = Buffer.from(await r.arrayBuffer());
    job.type = r.headers.get("content-type") || "audio/mpeg";
    job.status = "done";
  } catch (err) {
    console.error("[VOICE] failed:", err);
    job.status = "error";
    job.error = "Voice Studio is not reachable (it may still be starting)";
  } finally {
    running = false;
  }
}

export async function GET(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const id = new URL(request.url).searchParams.get("job");
  if (id) {
    const job = jobs.get(id);
    if (!job || job.user !== userId(session)) {
      return NextResponse.json({ status: "lost", error: "That job was lost (the site restarted). Please generate again." }, { status: 404 });
    }
    if (job.status === "running") return NextResponse.json({ status: "running" });
    if (job.status === "error") {
      jobs.delete(id);
      return NextResponse.json({ status: "error", error: job.error });
    }
    return new Response(new Uint8Array(job.audio!), {
      headers: { "Content-Type": job.type || "audio/mpeg", "Cache-Control": "no-store" },
    });
  }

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

  sweep();
  if (running) return NextResponse.json({ error: "Voice Studio is busy with another job. Try again in a moment." }, { status: 429 });
  running = true;

  const id = crypto.randomUUID();
  jobs.set(id, { user: userId(session), status: "running", created: Date.now() });
  void run(id, { model: "tts-1", voice, input, response_format: format, speed });
  return NextResponse.json({ id });
}
