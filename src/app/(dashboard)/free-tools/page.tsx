"use client";

// Free tools: a grid of tool cards. Each card has an illustrated banner, a logo badge,
// a name, a tag, a description and an action.

import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";

type Tool = {
  name: string;
  tag: string;
  headline: ReactNode;
  description: string;
  href?: string;
  stat: string;
  accent: string;
  logo: ReactNode;
  art: ReactNode;
};

const line = "#CDD1D6";

const artCls = "absolute inset-y-0 left-0 h-full w-1/2";

function VoiceArt() {
  const bars = [16, 34, 56, 26, 70, 42, 20, 50, 30];
  return (
    <svg viewBox="0 0 200 200" className={artCls} preserveAspectRatio="xMidYMid meet" aria-hidden>
      <g fill="none" stroke={line} strokeWidth="1.5">
        <circle cx="100" cy="100" r="42" />
        <circle cx="100" cy="100" r="68" opacity=".6" />
        <circle cx="100" cy="100" r="94" opacity=".3" />
      </g>
      <g fill="#fff" stroke={line} strokeWidth="1.5">
        {bars.map((h, i) => (
          <rect key={i} x={48 + i * 11.5} y={100 - h / 2} width="7" height={h} rx="3.5" />
        ))}
      </g>
    </svg>
  );
}

function ScribeArt() {
  return (
    <svg viewBox="0 0 200 200" className={artCls} preserveAspectRatio="xMidYMid meet" aria-hidden>
      <rect x="40" y="36" width="120" height="128" rx="12" fill="#fff" stroke={line} strokeWidth="1.5" />
      <g stroke={line} strokeWidth="6" strokeLinecap="round">
        <path d="M60 68h80M60 92h62M60 116h76M60 140h40" />
      </g>
    </svg>
  );
}

function TranslateArt() {
  return (
    <svg viewBox="0 0 200 200" className={artCls} preserveAspectRatio="xMidYMid meet" aria-hidden>
      <g fill="#fff" stroke={line} strokeWidth="1.5">
        <rect x="22" y="40" width="92" height="66" rx="12" />
        <rect x="86" y="100" width="92" height="66" rx="12" />
      </g>
      <g fill="none" stroke={line} strokeWidth="5" strokeLinecap="round">
        <path d="M42 62h40M42 82h26M106 122h40M106 142h26" />
      </g>
    </svg>
  );
}

const Logo = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="#111" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    {children}
  </svg>
);

const TOOLS: Tool[] = [
  {
    name: "Voice Engine",
    tag: "Voice studio",
    headline: (<>Fast <mark className="rounded-md bg-[#D9FF7A] px-1">voice</mark><br />generator.</>),
    description: "Turn any script into natural speech. Pick a voice, set the speed and download the clip.",
    href: "/free-tools/voice",
    stat: "Free · runs on our server",
    accent: "#D9FF7A",
    logo: <Logo><path d="M4 10v4M8 6v12M12 3v18M16 8v8M20 11v2" /></Logo>,
    art: <VoiceArt />,
  },
  {
    name: "Face Swap",
    tag: "Photo studio",
    headline: (<>Swap any <mark className="rounded-md bg-[#FFE3A3] px-1">face</mark><br />in seconds.</>),
    description: "Put the face from one photo onto another. Upload two photos and download the result.",
    href: "/free-tools/faceswap",
    stat: "Free · runs on our server",
    accent: "#FFE3A3",
    logo: <Logo><circle cx="12" cy="9" r="4" /><path d="M4 21c1-4 4-6 8-6s7 2 8 6" /></Logo>,
    art: <VoiceArt />,
  },
  {
    name: "Scribe",
    tag: "Coming soon",
    headline: (<>Speech to <mark className="rounded-md bg-[#BFE3FF] px-1">text</mark><br />in seconds.</>),
    description: "Upload audio or video and get a clean transcript you can copy or export.",
    stat: "Whisper models ready",
    accent: "#BFE3FF",
    logo: <Logo><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 8h6M9 12h6M9 16h3" /></Logo>,
    art: <ScribeArt />,
  },
  {
    name: "Lingo",
    tag: "Coming soon",
    headline: (<>Translate in <mark className="rounded-md bg-[#FFD3E0] px-1">200</mark><br />languages.</>),
    description: "Paste text, pick a language and get a translation you can send straight to Voice Engine.",
    stat: "NLLB model ready",
    accent: "#FFD3E0",
    logo: <Logo><path d="M3 5h10M8 3v2M5 5c1 4 4 7 8 8M11 5c-1 4-4 7-8 8M14 21l4-10 4 10M15.5 18h5" /></Logo>,
    art: <TranslateArt />,
  },
];

function Card({ t }: { t: Tool }) {
  const live = !!t.href;
  const body = (
    <div className="rounded-[26px] bg-white/70 p-1.5 shadow-sm ring-1 ring-black/[0.03]">
      <div className="overflow-hidden rounded-[20px] border border-gray-200 bg-white">
        <div className="relative aspect-[16/8] w-full bg-[#F4F4F5]">
          {t.art}
          <p className="absolute inset-y-0 right-0 flex w-1/2 items-center pr-5 text-[clamp(17px,1.7vw,24px)] font-medium leading-tight tracking-[-0.01em] text-gray-900">
            <span>{t.headline}</span>
          </p>
          <div
            className="absolute -bottom-5 left-4 flex h-12 w-12 items-center justify-center rounded-2xl border-[3px] border-white"
            style={{ background: t.accent }}
          >
            {t.logo}
          </div>
        </div>
        <div className="px-4 pb-4 pt-8">
          <div className="flex items-center gap-2">
            <h3 className="text-lg font-semibold tracking-[-0.01em] text-gray-900">{t.name}</h3>
            <span className="rounded-md bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-500">{t.tag}</span>
          </div>
          <p className="mt-1.5 text-sm leading-relaxed text-gray-500">{t.description}</p>
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-gray-200 px-4 py-3">
          <span
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3.5 text-sm font-medium shadow-sm ${
              live ? "border-gray-200 bg-white text-gray-900 group-hover:bg-gray-50" : "border-gray-100 bg-gray-50 text-gray-400"
            }`}
          >
            {live ? <>Open <ArrowRight size={14} /></> : "Soon"}
          </span>
          <span className="truncate text-xs text-gray-500">{t.stat}</span>
        </div>
      </div>
    </div>
  );
  return live ? (
    <Link href={t.href!} className="group block transition-transform hover:-translate-y-0.5">{body}</Link>
  ) : (
    <div className="group cursor-default opacity-90">{body}</div>
  );
}

export default function FreeToolsPage() {
  return (
    <div className="h-full w-full overflow-y-auto bg-[#F7F7F8]">
      <div className="mx-auto w-full max-w-[1400px] p-6 md:p-8">
        <h1 className="text-2xl font-semibold tracking-[-0.01em] text-[#18181B]">Free tools</h1>
        <p className="mt-1 text-sm text-gray-500">Small tools that run on our own server. No credits.</p>
        <div className="mt-6 grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-5">
          {TOOLS.map((t) => <Card key={t.name} t={t} />)}
        </div>
      </div>
    </div>
  );
}
