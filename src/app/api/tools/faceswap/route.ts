// ============================================================
// /api/tools/faceswap — background-job proxy to the FaceSwap service (Railway private network).
// Same pattern as /api/tools/voice. The API key never reaches the browser. One job at a time.
//   GET            -> { ok, configured }                health of the service
//   POST (multipart: source, target, which?, consent, mode?="video") -> { id }
//   GET ?job=ID    -> { status:"running", progress? } | { status:"error", error } | JPEG (photo) or MP4 (video) bytes when done
// Video jobs run inside the service (it keeps the file); here we just map our job id to its id and poll it.
// Jobs live in memory (a redeploy loses them; the page shows a clear message).
// ============================================================
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const BASE = () => (process.env.FACESWAP_URL || "").replace(/\/$/, "");
const KEY = () => process.env.FACESWAP_API_KEY || "";
const UPSTREAM_TIMEOUT = 10 * 60 * 1000;
const KEEP_MS = 6 * 60 * 60 * 1000; // videos can take a long time
const MAX_BYTES = 8 * 1024 * 1024;

type Job = { user: string; status: "running" | "done" | "error"; error?: string; image?: Buffer; created: number; upstream?: string };
const MAX_VIDEO_BYTES = 120 * 1024 * 1024;
const jobs = new Map<string, Job>();
let running = false;

function sweep() {
  const now = Date.now();
  jobs.forEach((j, id) => { if (now - j.created > KEEP_MS) jobs.delete(id); });
}
const userId = (s: any) => String(s?.user?.id || s?.user?.email || "");

async function run(id: string, form: FormData) {
  const job = jobs.get(id)!;
  try {
    const r = await fetch(`${BASE()}/swap`, {
      method: "POST",
      headers: { Authorization: `Bearer ${KEY()}` },
      body: form,
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT),
    });
    if (!r.ok) {
      const j = await r.json().catch(() => null);
      console.error("[FACESWAP] upstream", r.status, JSON.stringify(j)?.slice(0, 300));
      job.status = "error";
      job.error = r.status === 422 && j?.error ? j.error : "Face swap could not process that";
      return;
    }
    job.image = Buffer.from(await r.arrayBuffer());
    job.status = "done";
  } catch (err) {
    console.error("[FACESWAP] failed:", err);
    job.status = "error";
    job.error = "Face swap is not reachable (it may still be starting)";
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
      return NextResponse.json({ status: "lost", error: "That job was lost (the site restarted). Please try again." }, { status: 404 });
    }
    if (job.upstream) {
      try {
        const sr = await fetch(`${BASE()}/jobs/${job.upstream}`, { headers: { Authorization: `Bearer ${KEY()}` }, cache: "no-store", signal: AbortSignal.timeout(15000) });
        const sj = await sr.json().catch(() => ({}));
        if (sr.status === 404 || sj.status === "lost") { jobs.delete(id); return NextResponse.json({ status: "lost", error: "The video was lost (face swap restarted). Please try again." }, { status: 404 }); }
        if (sj.status === "error") { jobs.delete(id); return NextResponse.json({ status: "error", error: sj.error || "Video face swap failed" }); }
        if (sj.status !== "done") return NextResponse.json({ status: "running", progress: sj.progress ?? 0 });
        const rr = await fetch(`${BASE()}/jobs/${job.upstream}/result`, { headers: { Authorization: `Bearer ${KEY()}` }, signal: AbortSignal.timeout(10 * 60 * 1000) });
        if (!rr.ok || !rr.body) return NextResponse.json({ status: "error", error: "Could not fetch the finished video" });
        return new Response(rr.body, { headers: { "Content-Type": "video/mp4", "Cache-Control": "no-store" } });
      } catch {
        return NextResponse.json({ status: "running", progress: 0 }); // brief network blip: keep polling
      }
    }
    if (job.status === "running") return NextResponse.json({ status: "running" });
    if (job.status === "error") { jobs.delete(id); return NextResponse.json({ status: "error", error: job.error }); }
    return new Response(new Uint8Array(job.image!), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store" } });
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
  if (!BASE() || !KEY()) return NextResponse.json({ error: "Face swap is not configured" }, { status: 503 });

  const form = await request.formData().catch(() => null);
  const source = form?.get("source");
  const target = form?.get("target");
  if (!(source instanceof File) || !(target instanceof File)) {
    return NextResponse.json({ error: "Add both photos first" }, { status: 400 });
  }
  if (form?.get("consent") !== "true") {
    return NextResponse.json({ error: "Please confirm you have permission to use these faces" }, { status: 400 });
  }
  const isVideo = form?.get("mode") === "video";
  if (!source.type.startsWith("image/") || source.size > MAX_BYTES) {
    return NextResponse.json({ error: "The face must be an image under 8 MB" }, { status: 400 });
  }
  if (isVideo) {
    if (!target.type.startsWith("video/")) return NextResponse.json({ error: "Add a video file" }, { status: 400 });
    if (target.size > MAX_VIDEO_BYTES) return NextResponse.json({ error: "The video must be under 120 MB" }, { status: 400 });
  } else if (!target.type.startsWith("image/") || target.size > MAX_BYTES) {
    return NextResponse.json({ error: "Each photo must be under 8 MB" }, { status: 400 });
  }

  sweep();
  if (isVideo) {
    const vf = new FormData();
    vf.set("source", source, "source");
    vf.set("target", target, "target");
    vf.set("which", form?.get("which") === "all" ? "all" : "largest");
    try {
      const r = await fetch(`${BASE()}/video`, { method: "POST", headers: { Authorization: `Bearer ${KEY()}` }, body: vf, signal: AbortSignal.timeout(5 * 60 * 1000) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.id) return NextResponse.json({ error: j.error || "Face swap could not start that video" }, { status: r.status === 429 ? 429 : 400 });
      const id = crypto.randomUUID();
      jobs.set(id, { user: userId(session), status: "running", created: Date.now(), upstream: j.id });
      return NextResponse.json({ id });
    } catch {
      return NextResponse.json({ error: "Face swap is not reachable (it may still be starting)" }, { status: 502 });
    }
  }
  if (running) return NextResponse.json({ error: "Face swap is busy with another job. Try again in a moment." }, { status: 429 });
  running = true;

  const out = new FormData();
  out.set("source", source, "source");
  out.set("target", target, "target");
  out.set("which", form?.get("which") === "all" ? "all" : "largest");

  const id = crypto.randomUUID();
  jobs.set(id, { user: userId(session), status: "running", created: Date.now() });
  void run(id, out);
  return NextResponse.json({ id });
}
