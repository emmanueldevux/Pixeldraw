"use client";

// Face Swap: put the face from one photo onto another. Two uploads, a consent tick, a result.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAuthGate } from "@/components/auth/AuthGate";
import { Loader2, Download, ArrowLeft, ImagePlus, Sparkles } from "lucide-react";

type Status = "checking" | "online" | "offline" | "off" | "signin";

function Drop({ label, hint, file, onFile, accept = "image/*" }: { label: string; hint: string; file: File | null; onFile: (f: File | null) => void; accept?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!file) { setUrl(""); return; }
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return (
    <button
      type="button"
      onClick={() => ref.current?.click()}
      className="group relative flex aspect-square w-full flex-col items-center justify-center overflow-hidden rounded-2xl border-2 border-dashed border-gray-300 bg-white text-gray-500 hover:border-gray-400"
    >
      <input ref={ref} type="file" accept={accept} hidden onChange={(e) => onFile(e.target.files?.[0] || null)} />
      {url ? (
        accept.startsWith("video") ? (
          <video src={url} muted className="h-full w-full object-cover" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt={label} className="h-full w-full object-cover" />
        )
      ) : (
        <>
          <ImagePlus size={28} />
          <span className="mt-2 text-sm font-semibold text-gray-900">{label}</span>
          <span className="mt-0.5 px-4 text-center text-xs">{hint}</span>
        </>
      )}
    </button>
  );
}

export default function FaceSwapPage() {
  const { isAuthenticated, requireAuth } = useAuthGate();
  const [status, setStatus] = useState<Status>("checking");
  const [face, setFace] = useState<File | null>(null);
  const [target, setTarget] = useState<File | null>(null);
  const [mode, setMode] = useState<"photo" | "video">("photo");
  const [progress, setProgress] = useState(0);
  const [all, setAll] = useState(false);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const [resultKind, setResultKind] = useState<"photo" | "video">("photo");

  useEffect(() => {
    if (!isAuthenticated) { setStatus("signin"); return; }
    setStatus("checking");
    fetch("/api/tools/faceswap")
      .then((r) => r.json())
      .then((j) => setStatus(!j.configured ? "off" : j.ok ? "online" : "offline"))
      .catch(() => setStatus("offline"));
  }, [isAuthenticated]);

  useEffect(() => {
    if (!busy) { setElapsed(0); return; }
    const t0 = Date.now();
    const id = setInterval(() => setElapsed((Date.now() - t0) / 1000), 250);
    return () => clearInterval(id);
  }, [busy]);

  async function swap() {
    if (!face || !target || !consent || busy) return;
    if (!isAuthenticated) { requireAuth(() => swap()); return; }
    setBusy(true);
    setError("");
    setProgress(0);
    const runMode = mode;
    try {
      const f = new FormData();
      f.set("source", face);
      f.set("target", target);
      f.set("which", all ? "all" : "largest");
      f.set("consent", "true");
      f.set("mode", runMode);
      const start = await fetch("/api/tools/faceswap", { method: "POST", body: f });
      if (start.status === 401) { requireAuth(() => swap()); return; }
      const sj = await start.json().catch(() => ({}));
      if (!start.ok || !sj.id) throw new Error(sj.error || "Something went wrong");

      let blob: Blob | null = null;
      let misses = 0;
      while (!blob) {
        await new Promise((res) => setTimeout(res, runMode === "video" ? 4000 : 2500));
        let r: Response;
        try {
          r = await fetch(`/api/tools/faceswap?job=${sj.id}`, { cache: "no-store" });
        } catch {
          if (++misses > 10) throw new Error("Lost connection while waiting. Please try again.");
          continue;
        }
        misses = 0;
        if (r.status === 401) { requireAuth(() => swap()); return; }
        if ((r.headers.get("content-type") || "").includes("application/json")) {
          const j = await r.json().catch(() => ({}));
          if (j.status === "running") { if (typeof j.progress === "number") setProgress(j.progress); continue; }
          throw new Error(j.error || "Something went wrong");
        }
        blob = await r.blob();
      }
      setResultKind(runMode);
      setResult((old) => { if (old) URL.revokeObjectURL(old); return URL.createObjectURL(blob!); });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  const offline = status === "off" || status === "offline";

  return (
    <div className="h-full w-full overflow-y-auto bg-[#F7F7F8]">
      <div className="mx-auto w-full max-w-4xl p-6 md:p-8">
        <Link href="/free-tools" className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-900">
          <ArrowLeft size={14} /> Free tools
        </Link>
        <h1 className="mt-3 text-2xl font-semibold tracking-[-0.01em] text-[#18181B]">Face Swap</h1>
        <p className="mt-1 text-sm text-gray-500">
          {mode === "photo" ? "Put the face from one photo onto another. Takes about 10 to 30 seconds." : "Put a face into a video (up to 60 seconds, audio kept). Longer clips take several minutes; you can leave this page open and wait."}
        </p>
        <div className="mt-4 inline-flex rounded-xl bg-gray-200/70 p-1 text-sm font-medium">
          {(["photo", "video"] as const).map((m) => (
            <button
              key={m}
              onClick={() => { if (!busy) { setMode(m); setTarget(null); setResult(""); setError(""); } }}
              className={`rounded-lg px-4 py-1.5 capitalize ${mode === m ? "bg-white text-gray-900 shadow-sm" : "text-gray-500"}`}
            >
              {m}
            </button>
          ))}
        </div>

        {offline && (
          <p className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
            {status === "off" ? "Face Swap is not switched on yet." : "Face Swap is asleep or starting. Try again in a minute."}
          </p>
        )}

        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          <Drop label="Face to use" hint="A clear, front-facing photo" file={face} onFile={setFace} />
          <Drop
            label={mode === "photo" ? "Target photo" : "Target video"}
            hint={mode === "photo" ? "The photo to put the face on" : "MP4 or MOV, up to 60 seconds"}
            file={target}
            onFile={setTarget}
            accept={mode === "photo" ? "image/*" : "video/*"}
          />
          <div className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-2xl border border-gray-200 bg-white">
            {result && !busy ? (
              resultKind === "video" ? (
                <video src={result} controls className="h-full w-full object-cover" />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={result} alt="Result" className="h-full w-full object-cover" />
              )
            ) : busy ? (
              <div className="flex w-full flex-col items-center px-6 text-sm text-gray-500">
                <Loader2 className="animate-spin" size={26} />
                <span className="mt-2 tabular-nums">
                  {mode === "video" ? `${Math.round(progress * 100)}% · ` : ""}{Math.floor(elapsed / 60)}:{String(Math.floor(elapsed % 60)).padStart(2, "0")}
                </span>
                {mode === "video" && (
                  <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-gray-200">
                    <div className="h-full bg-gray-900 transition-all" style={{ width: `${Math.round(progress * 100)}%` }} />
                  </div>
                )}
              </div>
            ) : (
              <span className="px-6 text-center text-sm text-gray-400">Your result appears here</span>
            )}
          </div>
        </div>

        <div className="mt-5 space-y-3">
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
            Replace every face in the target (default: just the biggest one)
          </label>
          <label className="flex items-start gap-2 text-sm text-gray-700">
            <input type="checkbox" className="mt-0.5" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            I have permission from the people in both photos, and I won&apos;t use the result to mislead or harm anyone.
          </label>
        </div>

        {error && <p className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button
            onClick={swap}
            disabled={!face || !target || !consent || busy || offline}
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-gray-900 px-5 text-sm font-semibold !text-white hover:bg-gray-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />} Swap face
          </button>
          {result && !busy && (
            <a href={result} download={resultKind === "video" ? "face-swap.mp4" : "face-swap.jpg"} className="inline-flex h-11 items-center gap-2 rounded-xl border border-gray-200 bg-white px-5 text-sm font-semibold text-gray-900 hover:bg-gray-50">
              <Download size={16} /> Download
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
