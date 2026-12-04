"use client";

// Free tools: Voice Studio, laid out like the AI Studio page (chat in the middle,
// Settings / Files on the right, a drawer below lg).

import { useEffect, useRef, useState } from "react";
import { Loader2, Mic, SlidersHorizontal, X, Download, Send } from "lucide-react";

type Status = "checking" | "online" | "offline" | "off";
type Clip = { id: string; text: string; url: string; format: string; speed: number; seconds: number };

export default function FreeToolsPage() {
  const [status, setStatus] = useState<Status>("checking");
  const [text, setText] = useState("");
  const [speed, setSpeed] = useState(1);
  const [format, setFormat] = useState("mp3");
  const [voice, setVoice] = useState("default");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [clips, setClips] = useState<Clip[]>([]);
  const [rightOpen, setRightOpen] = useState(false);
  const [tab, setTab] = useState<"settings" | "files">("settings");
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch("/api/tools/voice")
      .then((r) => r.json())
      .then((j) => setStatus(!j.configured ? "off" : j.ok ? "online" : "offline"))
      .catch(() => setStatus("offline"));
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [clips.length, busy]);

  async function generate() {
    const input = text.trim();
    if (!input || busy) return;
    setBusy(true);
    setError("");
    const started = Date.now();
    try {
      const r = await fetch("/api/tools/voice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input, speed, format, voice }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Something went wrong");
      const url = URL.createObjectURL(await r.blob());
      setClips((c) => [...c, { id: String(Date.now()), text: input, url, format, speed, seconds: Math.round((Date.now() - started) / 1000) }]);
      setText("");
      setStatus("online");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  const dot = status === "online" ? "bg-green-500" : status === "checking" ? "bg-gray-300" : "bg-red-500";
  const label = { checking: "Checking…", online: "Online", offline: "Offline or starting", off: "Not configured" }[status];

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#FAFAFA] font-sans">
      <header className="flex shrink-0 items-center justify-between border-b border-gray-200 bg-white px-4 py-3">
        <a href="/free-tools" className="mr-3 text-xs font-medium text-gray-500 hover:text-gray-900">← Tools</a>
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gray-900 text-white">
            <Mic size={15} />
          </div>
          <div>
            <p className="text-sm font-semibold text-gray-900">Voice Studio</p>
            <p className="flex items-center gap-1.5 text-xs text-gray-500">
              <span className={`h-1.5 w-1.5 rounded-full ${dot}`} /> {label}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setRightOpen(true)}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-gray-200 px-2.5 text-xs font-medium text-gray-700 hover:bg-gray-50 lg:hidden"
        >
          <SlidersHorizontal size={13} className="text-gray-500" /> Settings
        </button>
      </header>

      <div className="flex flex-1 overflow-hidden">
        {/* MIDDLE */}
        <div className="relative flex min-w-0 flex-1 flex-col">
          <div ref={scrollRef} className="flex flex-1 flex-col items-center overflow-y-auto p-4">
            <div className="w-full max-w-2xl space-y-4 pt-4">
              {clips.length === 0 && !busy && (
                <div className="py-16 text-center">
                  <p className="text-lg font-semibold text-gray-900">Turn text into speech</p>
                  <p className="mt-1 text-sm text-gray-500">Type a script below. Your clips appear here and in Files.</p>
                </div>
              )}
              {clips.map((c) => (
                <div key={c.id} className="space-y-2">
                  <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-gray-900 px-4 py-2.5 text-sm text-white">{c.text}</div>
                  <div className="max-w-[85%] rounded-2xl rounded-bl-md border border-gray-200 bg-white p-3">
                    <audio controls src={c.url} className="w-full" />
                    <div className="mt-2 flex items-center justify-between text-xs text-gray-500">
                      <span>{c.format.toUpperCase()} · {c.speed.toFixed(2)}× · made in {c.seconds}s</span>
                      <a href={c.url} download={`voice-${c.id}.${c.format}`} className="inline-flex items-center gap-1 font-medium text-blue-600">
                        <Download size={12} /> Download
                      </a>
                    </div>
                  </div>
                </div>
              ))}
              {busy && (
                <div className="flex max-w-[85%] items-center gap-2 rounded-2xl rounded-bl-md border border-gray-200 bg-white px-4 py-3 text-sm text-gray-500">
                  <Loader2 size={14} className="animate-spin" /> Generating… the first one can take a minute
                </div>
              )}
              {error && <p className="rounded-xl border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
            </div>
          </div>

          {/* Prompt box, docked */}
          <div className="shrink-0 bg-[#FAFAFA] px-4 pb-6">
            <div className="mx-auto w-full max-w-2xl rounded-2xl border border-gray-200 bg-white p-2 shadow-sm">
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) generate();
                }}
                maxLength={4096}
                rows={3}
                placeholder="Type or paste what should be spoken…  (Ctrl+Enter to generate)"
                className="w-full resize-none bg-transparent p-2 text-sm outline-none"
              />
              <div className="flex items-center justify-between px-1 pb-1">
                <span className="text-xs text-gray-400">{text.length} / 4096</span>
                <button
                  onClick={generate}
                  disabled={busy || !text.trim() || status === "off"}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-gray-900 px-4 text-sm font-semibold text-white disabled:opacity-40"
                >
                  {busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Generate
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT SIDEBAR (a drawer below lg) */}
        {rightOpen && <div className="fixed inset-0 z-40 bg-black/30 lg:hidden" onClick={() => setRightOpen(false)} aria-hidden />}
        <div
          className={`fixed inset-x-0 bottom-0 z-50 flex h-[88vh] shrink-0 flex-col rounded-t-2xl border-l border-gray-200 bg-white shadow-2xl transition-transform duration-300 ease-out ${
            rightOpen ? "translate-y-0" : "pointer-events-none translate-y-full"
          } lg:pointer-events-auto lg:static lg:z-20 lg:h-full lg:w-[380px] lg:translate-y-0 lg:rounded-none lg:shadow-[-4px_0_24px_rgba(0,0,0,0.02)]`}
        >
          <button
            type="button"
            onClick={() => setRightOpen(false)}
            aria-label="Close settings"
            className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 lg:hidden"
          >
            <X size={16} />
          </button>
          <div className="border-b border-gray-100 p-4">
            <div className="flex rounded-xl border border-gray-200 bg-[#F5F5F7] p-1">
              {(["settings", "files"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  className={`flex-1 rounded-lg py-2 text-sm font-semibold capitalize transition-all ${
                    tab === t ? "border border-gray-200/50 bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-700"
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          {tab === "settings" ? (
            <div className="flex-1 space-y-6 overflow-y-auto p-4">
              <div>
                <label className="text-sm font-semibold text-gray-900">Voice</label>
                <input
                  value={voice}
                  onChange={(e) => setVoice(e.target.value)}
                  className="mt-2 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm outline-none focus:border-blue-400"
                />
                <p className="mt-1 text-xs text-gray-500">&ldquo;default&rdquo;, or a saved voice profile ID from VoiceStudio.</p>
              </div>
              <div>
                <div className="flex items-center justify-between">
                  <label className="text-sm font-semibold text-gray-900">Speed</label>
                  <span className="text-sm text-gray-500">{speed.toFixed(2)}×</span>
                </div>
                <input type="range" min={0.5} max={2} step={0.05} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className="mt-2 w-full" />
              </div>
              <div>
                <label className="text-sm font-semibold text-gray-900">Format</label>
                <div className="mt-2 flex gap-2">
                  {["mp3", "wav"].map((f) => (
                    <button
                      key={f}
                      onClick={() => setFormat(f)}
                      className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${format === f ? "border-gray-900 bg-gray-900 text-white" : "border-gray-200 text-gray-700"}`}
                    >
                      {f.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {clips.length === 0 ? (
                <div className="py-10 text-center text-sm text-gray-400">No clips yet.</div>
              ) : (
                [...clips].reverse().map((c) => (
                  <div key={c.id} className="rounded-xl border border-gray-200 p-3">
                    <p className="line-clamp-2 text-sm text-gray-800">{c.text}</p>
                    <audio controls src={c.url} className="mt-2 w-full" />
                    <a href={c.url} download={`voice-${c.id}.${c.format}`} className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-blue-600">
                      <Download size={12} /> Download
                    </a>
                  </div>
                ))
              )}
              {clips.length > 0 && <p className="text-center text-xs text-gray-400">Clips stay until you leave this page.</p>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
