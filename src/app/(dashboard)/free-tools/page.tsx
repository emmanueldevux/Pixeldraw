"use client";

import { useEffect, useRef, useState } from "react";

type Status = "checking" | "online" | "offline" | "off";

export default function FreeToolsPage() {
  const [status, setStatus] = useState<Status>("checking");
  const [text, setText] = useState("");
  const [speed, setSpeed] = useState(1);
  const [format, setFormat] = useState("mp3");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [audioUrl, setAudioUrl] = useState("");
  const last = useRef("");

  useEffect(() => {
    fetch("/api/tools/voice")
      .then((r) => r.json())
      .then((j) => setStatus(!j.configured ? "off" : j.ok ? "online" : "offline"))
      .catch(() => setStatus("offline"));
  }, []);

  async function generate() {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/tools/voice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: text, speed, format }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Something went wrong");
      const url = URL.createObjectURL(await r.blob());
      if (last.current) URL.revokeObjectURL(last.current);
      last.current = url;
      setAudioUrl(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  const dot = status === "online" ? "bg-green-500" : status === "checking" ? "bg-gray-300" : "bg-red-500";
  const label = { checking: "Checking…", online: "Online", offline: "Offline or starting", off: "Not configured" }[status];

  return (
    <div className="mx-auto max-w-2xl px-6 py-8">
      <h1 className="text-2xl font-semibold text-gray-900">Free tools</h1>
      <div className="mt-6 rounded-2xl border border-gray-200 p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-gray-900">Voice Studio</h2>
          <span className="flex items-center gap-2 text-sm text-gray-500">
            <span className={`h-2 w-2 rounded-full ${dot}`} /> {label}
          </span>
        </div>
        <p className="mt-1 text-sm text-gray-500">Turn text into speech.</p>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={4096}
          rows={6}
          placeholder="Type or paste what should be spoken…"
          className="mt-4 w-full rounded-xl border border-gray-200 p-3 text-sm outline-none focus:border-blue-400"
        />
        <div className="mt-3 flex flex-wrap items-center gap-4 text-sm text-gray-600">
          <label className="flex items-center gap-2">
            Speed
            <input type="range" min={0.5} max={2} step={0.05} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} />
            {speed.toFixed(2)}×
          </label>
          <label className="flex items-center gap-2">
            Format
            <select value={format} onChange={(e) => setFormat(e.target.value)} className="rounded-lg border border-gray-200 px-2 py-1">
              {["mp3", "wav"].map((f) => <option key={f}>{f}</option>)}
            </select>
          </label>
          <button
            onClick={generate}
            disabled={busy || !text.trim() || status === "off"}
            className="ml-auto rounded-xl bg-gray-900 px-4 py-2 font-semibold text-white disabled:opacity-40"
          >
            {busy ? "Generating… (can take a minute)" : "Generate"}
          </button>
        </div>
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
        {audioUrl && (
          <div className="mt-4">
            <audio controls src={audioUrl} className="w-full" />
            <a href={audioUrl} download={`voice.${format}`} className="mt-2 inline-block text-sm text-blue-600">Download</a>
          </div>
        )}
      </div>
    </div>
  );
}
