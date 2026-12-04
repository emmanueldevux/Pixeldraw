// ============================================================
// /api/tools/voice/voices — voice profiles on the VoiceStudio service (login-gated).
//   GET                      -> { voices: [{ id, name, kind }] }
//   POST multipart           -> create a voice
//        kind=clone:  name, audio (file), text? (transcript of the audio)
//        kind=design: name, description (e.g. "warm elderly British storyteller")
//   DELETE ?id=<profile id>  -> remove a voice
// ============================================================
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const BASE = () => (process.env.VOICESTUDIO_URL || "").replace(/\/$/, "");
const KEY = () => process.env.VOICESTUDIO_API_KEY || "";
const auth = () => ({ Authorization: `Bearer ${KEY()}` });

async function guard() {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!BASE() || !KEY()) return NextResponse.json({ error: "Voice Studio is not configured" }, { status: 503 });
  return null;
}

export async function GET() {
  const denied = await guard();
  if (denied) return denied;
  try {
    const r = await fetch(`${BASE()}/profiles`, { headers: auth(), cache: "no-store", signal: AbortSignal.timeout(15000) });
    if (!r.ok) return NextResponse.json({ voices: [], error: "Could not load voices" }, { status: 502 });
    const list = (await r.json()) as Array<{ id: string; name: string; kind?: string }>;
    return NextResponse.json({ voices: (Array.isArray(list) ? list : []).map((p) => ({ id: p.id, name: p.name, kind: p.kind || "clone" })) });
  } catch {
    return NextResponse.json({ voices: [], error: "Voice Studio is not reachable (it may still be starting)" }, { status: 502 });
  }
}

export async function POST(request: Request) {
  const denied = await guard();
  if (denied) return denied;
  const form = await request.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const name = String(form.get("name") || "").trim().slice(0, 60);
  const kind = form.get("kind") === "design" ? "design" : "clone";
  if (!name) return NextResponse.json({ error: "Give the voice a name" }, { status: 400 });

  const out = new FormData();
  out.set("name", name);
  out.set("kind", kind);

  try {
    if (kind === "clone") {
      const audio = form.get("audio");
      if (!(audio instanceof File) || audio.size === 0) return NextResponse.json({ error: "Add an audio sample first" }, { status: 400 });
      if (audio.size > 25 * 1024 * 1024) return NextResponse.json({ error: "Sample is too large (max 25 MB)" }, { status: 400 });
      out.set("ref_audio", audio, audio.name || "sample.wav");
      const text = String(form.get("text") || "").trim().slice(0, 2000);
      if (text) out.set("ref_text", text);
    } else {
      const description = String(form.get("description") || "").trim().slice(0, 2000);
      if (!description) return NextResponse.json({ error: "Describe the voice first" }, { status: 400 });
      const d = await fetch(`${BASE()}/design/describe`, {
        method: "POST",
        headers: { ...auth(), "Content-Type": "application/json" },
        body: JSON.stringify({ description }),
        signal: AbortSignal.timeout(30000),
      });
      const j = d.ok ? await d.json().catch(() => ({})) : {};
      out.set("instruct", String(j.instruct || description));
    }

    const r = await fetch(`${BASE()}/profiles`, { method: "POST", headers: auth(), body: out, signal: AbortSignal.timeout(100000) });
    if (!r.ok) {
      console.error("[VOICE] create profile", r.status, (await r.text()).slice(0, 300));
      return NextResponse.json({ error: "Could not save that voice" }, { status: 502 });
    }
    const p = await r.json();
    return NextResponse.json({ voice: { id: p.id, name: p.name || name, kind } });
  } catch (err) {
    console.error("[VOICE] create profile failed:", err);
    return NextResponse.json({ error: "Voice Studio is not reachable (it may still be starting)" }, { status: 502 });
  }
}

export async function DELETE(request: Request) {
  const denied = await guard();
  if (denied) return denied;
  const id = new URL(request.url).searchParams.get("id") || "";
  if (!/^[\w-]{1,80}$/.test(id)) return NextResponse.json({ error: "Bad id" }, { status: 400 });
  try {
    const r = await fetch(`${BASE()}/profiles/${id}`, { method: "DELETE", headers: auth(), signal: AbortSignal.timeout(15000) });
    return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Could not delete" }, { status: 502 });
  } catch {
    return NextResponse.json({ error: "Voice Studio is not reachable" }, { status: 502 });
  }
}
