"use client";

// Voice Engine: a voice-AI interface. Script editor on the left, a player for the result,
// Settings / History on the right (a drawer below lg). No chat.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAuthGate } from "@/components/auth/AuthGate";
import { Loader2, SlidersHorizontal, X, Download, Play, Pause, Sparkles, ArrowLeft, Trash2, Mic, Upload, Square, Check, Plus } from "lucide-react";

type Status = "checking" | "online" | "offline" | "off" | "signin";
type Voice = { id: string; name: string; kind: string };
type Clip = { id: string; text: string; url: string; format: string; speed: number; seconds: number };

const fmt = (s: number) => (isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "0:00");

function Player({ clip, autoPlay }: { clip: Clip; autoPlay?: boolean }) {
  const ref = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [d, setD] = useState(0);

  useEffect(() => {
    setT(0);
    setPlaying(false);
    if (autoPlay) ref.current?.play().catch(() => {});
  }, [clip.id, autoPlay]);

  const bars = Array.from({ length: 56 }, (_, i) => 18 + Math.abs(Math.sin(i * 1.7) * 52 + Math.cos(i * 0.6) * 22));
  const pct = d ? t / d : 0;

  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
      <audio
        ref={ref}
        src={clip.url}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onTimeUpdate={(e) => setT(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setD(e.currentTarget.duration)}
      />
      <div className="flex items-center gap-4">
        <button
          onClick={() => (playing ? ref.current?.pause() : ref.current?.play())}
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gray-900 text-white hover:bg-gray-700"
          aria-label={playing ? "Pause" : "Play"}
        >
          {playing ? <Pause size={18} /> : <Play size={18} className="ml-0.5" />}
        </button>
        <div
          className="flex h-12 flex-1 cursor-pointer items-center gap-[2px]"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            if (ref.current && d) ref.current.currentTime = ((e.clientX - r.left) / r.width) * d;
          }}
        >
          {bars.map((h, i) => (
            <span key={i} className={`flex-1 rounded-full ${i / bars.length < pct ? "bg-gray-900" : "bg-gray-200"}`} style={{ height: `${h}%` }} />
          ))}
        </div>
        <span className="w-20 shrink-0 text-right text-xs tabular-nums text-gray-500">{fmt(t)} / {fmt(d)}</span>
      </div>
      <div className="mt-3 flex items-center justify-between text-xs text-gray-500">
        <span>{clip.format.toUpperCase()} · {clip.speed.toFixed(2)}× · made in {clip.seconds}s</span>
        <a href={clip.url} download={`voxa-${clip.id}.${clip.format}`} className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-gray-900 px-4 text-sm font-semibold !text-white hover:bg-gray-700">
          <Download size={14} /> Download
        </a>
      </div>
    </div>
  );
}

export default function VoiceEnginePage() {
  const { isAuthenticated, requireAuth } = useAuthGate();
  const [status, setStatus] = useState<Status>("checking");
  const [text, setText] = useState("");
  const [speed, setSpeed] = useState(1);
  const [format, setFormat] = useState("mp3");
  const [voice, setVoice] = useState("default");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [clips, setClips] = useState<Clip[]>([]);
  const [current, setCurrent] = useState<Clip | null>(null);
  const [fresh, setFresh] = useState(false);
  const [rightOpen, setRightOpen] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [estimate, setEstimate] = useState(60);

  useEffect(() => {
    if (!busy) { setElapsed(0); return; }
    const t0 = Date.now();
    const id = setInterval(() => setElapsed((Date.now() - t0) / 1000), 250);
    return () => clearInterval(id);
  }, [busy]);

  const [tab, setTab] = useState<"voices" | "settings" | "history">("voices");
  const [voices, setVoices] = useState<Voice[]>([]);
  const [voicesErr, setVoicesErr] = useState("");
  const [adding, setAdding] = useState<null | "clone" | "design">(null);
  const [vName, setVName] = useState("");
  const [vText, setVText] = useState("");
  const [vDesc, setVDesc] = useState("");
  const [vFile, setVFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [recording, setRecording] = useState(false);
  const recRef = useRef<MediaRecorder | null>(null);

  async function loadVoices() {
    if (!isAuthenticated) { setVoices([]); setVoicesErr(""); return; }
    try {
      const j = await (await fetch("/api/tools/voice/voices")).json();
      setVoices(j.voices || []);
      setVoicesErr(j.error || "");
    } catch {
      setVoicesErr("Could not load voices");
    }
  }

  useEffect(() => { loadVoices(); }, [isAuthenticated]);

  async function toggleRecord() {
    if (recording) { recRef.current?.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        setVFile(new File(chunks, "recording.webm", { type: rec.mimeType || "audio/webm" }));
        setRecording(false);
      };
      recRef.current = rec;
      rec.start();
      setRecording(true);
    } catch {
      setVoicesErr("Microphone access was blocked");
    }
  }

  async function saveVoice() {
    if (!adding || saving) return;
    if (!isAuthenticated) { requireAuth(() => saveVoice()); return; }
    setSaving(true);
    setVoicesErr("");
    try {
      const f = new FormData();
      f.set("kind", adding);
      f.set("name", vName);
      if (adding === "clone") { if (vFile) f.set("audio", vFile); f.set("text", vText); }
      else f.set("description", vDesc);
      const r = await fetch("/api/tools/voice/voices", { method: "POST", body: f });
      const j = await r.json().catch(() => ({}));
      if (r.status === 401) { requireAuth(() => saveVoice()); return; }
      if (!r.ok) throw new Error(j.error || "Could not save that voice");
      await loadVoices();
      setVoice(j.voice.id);
      setAdding(null); setVName(""); setVText(""); setVDesc(""); setVFile(null);
    } catch (e) {
      setVoicesErr(e instanceof Error ? e.message : "Could not save that voice");
    } finally {
      setSaving(false);
    }
  }

  async function removeVoice(id: string) {
    if (!confirm("Delete this voice?")) return;
    await fetch(`/api/tools/voice/voices?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    if (voice === id) setVoice("default");
    loadVoices();
  }

  useEffect(() => {
    if (!isAuthenticated) { setStatus("signin"); return; }
    setStatus("checking");
    fetch("/api/tools/voice")
      .then((r) => r.json())
      .then((j) => setStatus(!j.configured ? "off" : j.ok ? "online" : "offline"))
      .catch(() => setStatus("offline"));
  }, [isAuthenticated]);

  async function generate() {
    const input = text.trim();
    if (!input || busy) return;
    if (!isAuthenticated) { requireAuth(() => generate()); return; }
    setEstimate(45 + input.length / 8);
    setBusy(true);
    setError("");
    const started = Date.now();
    try {
      const start = await fetch("/api/tools/voice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input, speed, format, voice }),
      });
      if (start.status === 401) { requireAuth(() => generate()); return; }
      const startJson = await start.json().catch(() => ({}));
      if (!start.ok || !startJson.id) throw new Error(startJson.error || "Something went wrong");

      // Poll until the audio is ready (no timeout on our side)
      let blob: Blob | null = null;
      let misses = 0;
      while (!blob) {
        await new Promise((res) => setTimeout(res, 3000));
        let r: Response;
        try {
          r = await fetch(`/api/tools/voice?job=${startJson.id}`, { cache: "no-store" });
        } catch {
          if (++misses > 10) throw new Error("Lost connection while waiting. Please try again.");
          continue;
        }
        misses = 0;
        if (r.status === 401) { requireAuth(() => generate()); return; }
        const type = r.headers.get("content-type") || "";
        if (type.includes("application/json")) {
          const j = await r.json().catch(() => ({}));
          if (j.status === "running") continue;
          throw new Error(j.error || "Something went wrong");
        }
        if (!r.ok) throw new Error("Something went wrong");
        blob = await r.blob();
      }
      const url = URL.createObjectURL(blob);
      const clip = { id: String(Date.now()), text: input, url, format, speed, seconds: Math.round((Date.now() - started) / 1000) };
      setClips((c) => [clip, ...c]);
      setCurrent(clip);
      setFresh(true);
      setStatus("online");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  const dot = status === "online" ? "bg-green-500" : status === "checking" || status === "signin" ? "bg-gray-300" : "bg-red-500";
  const label = { checking: "Checking…", online: "Online", offline: "Offline or starting", off: "Not configured", signin: "Sign in to use" }[status];

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#FAFAFA]">
      <header className="flex shrink-0 items-center justify-between border-b border-gray-200 bg-white px-4 py-3">
        <div className="flex items-center gap-3">
          <Link href="/free-tools" className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100" aria-label="Back to tools">
            <ArrowLeft size={16} />
          </Link>
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#D9FF7A]">
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="#111" strokeWidth="2.2" strokeLinecap="round"><path d="M4 10v4M8 6v12M12 3v18M16 8v8M20 11v2" /></svg>
          </div>
          <div>
            <p className="text-sm font-semibold text-gray-900">Voice Engine</p>
            <p className="flex items-center gap-1.5 text-xs text-gray-500"><span className={`h-1.5 w-1.5 rounded-full ${dot}`} /> {label}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => { setTab("voices"); setRightOpen(true); }}
            title="Change voice"
            className="inline-flex h-8 max-w-[220px] items-center gap-2 rounded-full border border-gray-200 bg-gray-50 pl-2.5 pr-3 text-xs hover:bg-gray-100"
          >
            <Mic size={13} className="shrink-0 text-gray-500" />
            <span className="text-gray-500">Voice</span>
            <span className="truncate font-semibold text-gray-900">
              {voice === "default" ? "Default" : voices.find((v) => v.id === voice)?.name || "Custom"}
            </span>
          </button>
          <button
            onClick={() => setRightOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-gray-200 px-2.5 text-xs font-medium text-gray-700 hover:bg-gray-50 lg:hidden"
          >
            <SlidersHorizontal size={13} /> Settings
          </button>
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden">
        <main className="flex min-w-0 flex-1 flex-col overflow-y-auto p-4 sm:p-8">
          <div className="mx-auto w-full max-w-2xl space-y-5">
            <div className="rounded-2xl border-2 border-dotted border-gray-300 bg-white shadow-sm focus-within:border-gray-500">
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) generate(); }}
                maxLength={4096}
                placeholder="Type or paste what should be spoken…"
                className="!text-gray-900 placeholder:text-gray-400 h-64 w-full resize-none rounded-t-2xl bg-transparent p-5 text-base leading-relaxed outline-none"
              />
              <div className="flex items-center justify-between border-t-2 border-dotted border-gray-200 px-4 py-3">
                <div className="flex items-center gap-3 text-xs text-gray-400">
                  <span>{text.length} / 4096</span>
                  <span className="hidden sm:inline">Ctrl+Enter to generate</span>
                </div>
                <button
                  onClick={generate}
                  disabled={busy || !text.trim() || status === "off"}
                  className="inline-flex h-10 items-center gap-2 rounded-xl bg-gray-900 px-5 text-sm font-semibold text-white hover:bg-gray-700 disabled:opacity-40"
                >
                  {busy ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
                  {busy ? "Generating…" : "Generate speech"}
                </button>
              </div>
            </div>

            {busy && (
              <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
                <div className="mb-2 flex items-center justify-between text-sm">
                  <span className="font-medium text-gray-900">Creating your audio…</span>
                  <span className="tabular-nums text-gray-500">{Math.round(elapsed)}s</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-gray-100">
                  <div
                    className="h-full rounded-full bg-gray-900 transition-[width] duration-300 ease-out"
                    style={{ width: `${Math.min(95, (1 - Math.exp(-elapsed / estimate)) * 100)}%` }}
                  />
                </div>
                <p className="mt-2 text-xs text-gray-500">Usually about {Math.round(estimate)} seconds for this script. The first clip after a quiet spell takes longer.</p>
              </div>
            )}
            {error && <p className="rounded-xl border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
            {current && <Player clip={current} autoPlay={fresh} />}
          </div>
        </main>

        {rightOpen && <div className="fixed inset-0 z-40 bg-black/30 lg:hidden" onClick={() => setRightOpen(false)} aria-hidden />}
        <aside
          className={`fixed inset-x-0 bottom-0 z-50 flex h-[88vh] shrink-0 flex-col rounded-t-2xl border-gray-200 bg-white shadow-2xl transition-transform duration-300 ease-out ${
            rightOpen ? "translate-y-0" : "pointer-events-none translate-y-full"
          } lg:pointer-events-auto lg:static lg:z-20 lg:h-full lg:w-[360px] lg:translate-y-0 lg:rounded-none lg:border-l lg:shadow-none`}
        >
          <button onClick={() => setRightOpen(false)} aria-label="Close" className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 lg:hidden">
            <X size={16} />
          </button>
          <div className="border-b border-gray-100 p-4">
            <div className="flex rounded-xl border border-gray-200 bg-[#F5F5F7] p-1">
              {(["voices", "settings", "history"] as const).map((k) => (
                <button key={k} onClick={() => setTab(k)} className={`flex-1 rounded-lg py-2 text-sm font-semibold capitalize ${tab === k ? "border border-gray-200/50 bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-700"}`}>
                  {k}
                </button>
              ))}
            </div>
          </div>

          {tab === "voices" ? (
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {voicesErr && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600">{voicesErr}</p>}
              {adding ? (
                <div className="space-y-3 rounded-xl border border-gray-200 p-3">
                  <p className="text-sm font-semibold text-gray-900">{adding === "clone" ? "Clone a voice" : "Design a voice"}</p>
                  <input value={vName} onChange={(e) => setVName(e.target.value)} placeholder="Voice name" maxLength={60} className="!text-gray-900 placeholder:text-gray-400 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm outline-none focus:border-gray-400" />
                  {adding === "clone" ? (
                    <>
                      <div className="flex gap-2">
                        <label className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-700 hover:bg-gray-50">
                          <Upload size={14} /> Upload
                          <input type="file" accept="audio/*" className="hidden" onChange={(e) => setVFile(e.target.files?.[0] || null)} />
                        </label>
                        <button onClick={toggleRecord} className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-sm ${recording ? "border-red-300 bg-red-50 text-red-600" : "border-gray-200 text-gray-700 hover:bg-gray-50"}`}>
                          {recording ? <><Square size={13} /> Stop</> : <><Mic size={14} /> Record</>}
                        </button>
                      </div>
                      {vFile && <p className="flex items-center gap-1 text-xs text-green-600"><Check size={12} /> {vFile.name}</p>}
                      <textarea value={vText} onChange={(e) => setVText(e.target.value)} rows={3} placeholder="What the sample says (optional, improves quality)" className="!text-gray-900 placeholder:text-gray-400 w-full resize-none rounded-lg border border-gray-200 px-3 py-2 text-sm outline-none focus:border-gray-400" />
                      <p className="text-xs text-gray-500">Without a transcript, saving can take over a minute on our CPU server. Use 5 to 30 seconds of clean speech, one person, no music. Only clone voices you have permission to use.</p>
                    </>
                  ) : (
                    <textarea value={vDesc} onChange={(e) => setVDesc(e.target.value)} rows={3} placeholder="e.g. a warm elderly British storyteller, slightly raspy" className="!text-gray-900 placeholder:text-gray-400 w-full resize-none rounded-lg border border-gray-200 px-3 py-2 text-sm outline-none focus:border-gray-400" />
                  )}
                  <div className="flex gap-2">
                    <button onClick={saveVoice} disabled={saving || !vName.trim()} className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-gray-900 text-sm font-semibold text-white disabled:opacity-40">
                      {saving ? <Loader2 size={14} className="animate-spin" /> : null} {saving ? "Saving, up to a minute…" : "Save voice"}
                    </button>
                    <button onClick={() => { setAdding(null); setVoicesErr(""); }} className="h-9 rounded-lg border border-gray-200 px-3 text-sm text-gray-600">Cancel</button>
                  </div>
                </div>
              ) : (
                <div className="flex gap-2">
                  <button onClick={() => requireAuth(() => setAdding("clone"))} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-gray-200 bg-gray-100 px-3 py-2 text-sm font-medium text-gray-800 transition-colors hover:bg-gray-200"><Plus size={14} /> Clone voice</button>
                  <button onClick={() => requireAuth(() => setAdding("design"))} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-gray-200 bg-gray-100 px-3 py-2 text-sm font-medium text-gray-800 transition-colors hover:bg-gray-200"><Sparkles size={14} /> Design voice</button>
                </div>
              )}
              <p className="pt-1 text-xs font-semibold uppercase tracking-wide text-gray-400">Your voices</p>
              {[{ id: "default", name: "Default", kind: "built-in" }, ...voices].map((v) => (
                <div key={v.id} className={`flex items-center gap-2 rounded-xl border p-3 ${voice === v.id ? "border-gray-900" : "border-gray-200"}`}>
                  <button onClick={() => setVoice(v.id)} className="min-w-0 flex-1 text-left">
                    <p className="truncate text-sm font-medium text-gray-900">{v.name}</p>
                    <p className="text-xs capitalize text-gray-400">{v.kind}</p>
                  </button>
                  {voice === v.id && <Check size={15} className="text-gray-900" />}
                  {v.id !== "default" && (
                    <button onClick={() => removeVoice(v.id)} aria-label="Delete voice" className="text-gray-300 hover:text-red-500"><Trash2 size={14} /></button>
                  )}
                </div>
              ))}
            </div>
          ) : tab === "settings" ? (
            <div className="flex-1 space-y-6 overflow-y-auto p-4">
              <div>
                <label className="text-sm font-semibold text-gray-900">Voice</label>
                <p className="mt-2 rounded-xl border border-gray-200 px-3 py-2 text-sm text-gray-700">
                  {voice === "default" ? "Default" : voices.find((v) => v.id === voice)?.name || voice}
                </p>
                <button onClick={() => setTab("voices")} className="mt-1 text-xs font-medium text-blue-600">Change voice</button>
              </div>
              <div>
                <div className="flex items-center justify-between">
                  <label className="text-sm font-semibold text-gray-900">Speed</label>
                  <span className="text-sm text-gray-500">{speed.toFixed(2)}×</span>
                </div>
                <input type="range" min={0.5} max={2} step={0.05} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className="mt-2 w-full accent-gray-900" />
              </div>
              <div>
                <label className="text-sm font-semibold text-gray-900">Format</label>
                <div className="mt-2 flex gap-2">
                  {["mp3", "wav"].map((f) => (
                    <button key={f} onClick={() => setFormat(f)} className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${format === f ? "border-gray-900 bg-gray-900 text-white" : "border-gray-200 text-gray-700"}`}>
                      {f.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex-1 space-y-2 overflow-y-auto p-4">
              {clips.length === 0 ? (
                <p className="py-10 text-center text-sm text-gray-400">No clips yet.</p>
              ) : (
                <>
                  {clips.map((c) => (
                    <button
                      key={c.id}
                      onClick={() => { setCurrent(c); setFresh(false); setRightOpen(false); }}
                      className={`w-full rounded-xl border p-3 text-left hover:bg-gray-50 ${current?.id === c.id ? "border-gray-900" : "border-gray-200"}`}
                    >
                      <p className="line-clamp-2 text-sm text-gray-800">{c.text}</p>
                      <p className="mt-1 text-xs text-gray-400">{c.format.toUpperCase()} · {c.speed.toFixed(2)}×</p>
                    </button>
                  ))}
                  <button onClick={() => { setClips([]); setCurrent(null); }} className="mt-2 inline-flex items-center gap-1 text-xs text-gray-400 hover:text-red-500">
                    <Trash2 size={12} /> Clear history
                  </button>
                  <p className="text-xs text-gray-400">History is kept until you leave this page.</p>
                </>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
