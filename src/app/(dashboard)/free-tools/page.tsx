"use client";

// Free tools: a grid of tool cards. Each card has an illustrated banner, a logo badge,
// a name, a tag, a description and an action.

import Link from "next/link";
import type { ReactNode } from "react";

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
    name: "Voxa",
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
    description: "Paste text, pick a language and get a translation you can send straight to Voxa.",
    stat: "NLLB model ready",
    accent: "#FFD3E0",
    logo: <Logo><path d="M3 5h10M8 3v2M5 5c1 4 4 7 8 8M11 5c-1 4-4 7-8 8M14 21l4-10 4 10M15.5 18h5" /></Logo>,
    art: <TranslateArt />,
  },
];

function Card({ t }: { t: Tool }) {
  const live = !!t.href;
  const body = (
    <div className="flex flex-col gap-3.5 text-left">
      <div className="relative aspect-video w-full overflow-hidden rounded-[14px] border border-[#E3E3E6] bg-[#EFEFF1] transition-colors group-hover:bg-[#EAEAED]">
        {t.art}
        <p className="absolute inset-y-0 right-0 flex w-1/2 items-center pr-6 text-[clamp(18px,2vw,26px)] font-medium leading-tight tracking-[-0.01em] text-gray-900">
          <span>{t.headline}</span>
        </p>
      </div>
      <div className="flex items-start gap-3 px-1">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={{ background: t.accent }}>
          {t.logo}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[17px] font-semibold tracking-[-0.01em] text-[#18181B]">{t.name}</h3>
            <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${live ? "bg-gray-100 text-gray-500" : "bg-amber-50 text-amber-600"}`}>{t.tag}</span>
          </div>
          <p className="mt-1 text-sm leading-relaxed text-gray-500">{t.description}</p>
          <p className="mt-2 text-xs text-gray-400">{t.stat}</p>
        </div>
      </div>
    </div>
  );
  return live ? (
    <Link href={t.href!} className="group block">{body}</Link>
  ) : (
    <div className="group cursor-default opacity-70">{body}</div>
  );
}

export default function FreeToolsPage() {
  return (
    <div className="h-full w-full overflow-y-auto bg-white">
      <div className="mx-auto w-full max-w-[1400px] p-6 md:p-8">
        <h1 className="text-2xl font-semibold tracking-[-0.01em] text-[#18181B]">Free tools</h1>
        <p className="mt-1 text-sm text-gray-500">Small tools that run on our own server. No credits.</p>
        <div className="mt-8 grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-x-6 gap-y-9">
          {TOOLS.map((t) => <Card key={t.name} t={t} />)}
        </div>
      </div>
    </div>
  );
}
