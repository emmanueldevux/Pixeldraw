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

function VoiceArt() {
  const bars = [14, 30, 52, 24, 66, 40, 18, 48, 28, 12];
  return (
    <svg viewBox="0 0 400 200" className="absolute inset-0 h-full w-full" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <g fill="none" stroke={line} strokeWidth="1.5">
        <circle cx="70" cy="110" r="58" />
        <circle cx="70" cy="110" r="88" opacity=".6" />
        <circle cx="70" cy="110" r="118" opacity=".35" />
      </g>
      <g fill="#E8EAED" stroke={line} strokeWidth="1.5">
        {bars.map((h, i) => (
          <rect key={i} x={28 + i * 15} y={110 - h / 2} width="9" height={h} rx="4.5" />
        ))}
      </g>
      <g fill="#fff" stroke={line} strokeWidth="1.5">
        <rect x="318" y="26" width="46" height="62" rx="23" />
        <path d="M306 74c0 22 15 38 35 38s35-16 35-38M341 112v26M322 138h38" fill="none" />
      </g>
    </svg>
  );
}

function ScribeArt() {
  return (
    <svg viewBox="0 0 400 200" className="absolute inset-0 h-full w-full" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <g fill="#fff" stroke={line} strokeWidth="1.5">
        <rect x="40" y="30" width="150" height="130" rx="12" />
      </g>
      <g stroke={line} strokeWidth="6" strokeLinecap="round">
        <path d="M62 62h106M62 86h80M62 110h98M62 134h50" />
      </g>
      <path d="M215 95c20-18 40 18 60 0s40 18 60 0" fill="none" stroke={line} strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

function TranslateArt() {
  return (
    <svg viewBox="0 0 400 200" className="absolute inset-0 h-full w-full" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <g fill="#fff" stroke={line} strokeWidth="1.5">
        <rect x="36" y="36" width="120" height="84" rx="14" />
        <rect x="236" y="76" width="120" height="84" rx="14" />
      </g>
      <g fill="#E8EAED" stroke={line} strokeWidth="1.5">
        <path d="M70 120l-12 24 32-24z" />
        <path d="M322 160l12 24-32-24z" />
      </g>
      <path d="M170 78h50m-14-14l14 14-14 14M226 118h-50m14-14l-14 14 14 14" fill="none" stroke={line} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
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
    <div className="rounded-[28px] bg-white/70 p-2 shadow-sm ring-1 ring-black/[0.03]">
      <div className="overflow-hidden rounded-[22px] border border-gray-200 bg-white">
        <div className="relative h-44 bg-[#F4F4F5]">
          {t.art}
          <p className="absolute right-6 top-1/2 -translate-y-1/2 text-right text-[22px] font-medium leading-tight text-gray-900 sm:text-2xl">{t.headline}</p>
          <div
            className="absolute -bottom-6 left-5 flex h-14 w-14 items-center justify-center rounded-2xl border-4 border-white"
            style={{ background: t.accent }}
          >
            {t.logo}
          </div>
        </div>
        <div className="px-5 pb-5 pt-9">
          <div className="flex items-center gap-2">
            <h3 className="text-xl font-semibold text-gray-900">{t.name}</h3>
            <span className="rounded-md bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-500">{t.tag}</span>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-gray-500">{t.description}</p>
        </div>
        <div className="flex items-center justify-between border-t border-gray-200 px-5 py-4">
          <span
            className={`inline-flex h-10 items-center gap-1.5 rounded-xl border px-4 text-sm font-medium shadow-sm ${
              live ? "border-gray-200 bg-white text-gray-900 group-hover:bg-gray-50" : "border-gray-100 bg-gray-50 text-gray-400"
            }`}
          >
            {live ? <>Open <ArrowRight size={14} /></> : "Soon"}
          </span>
          <span className="text-sm text-gray-500">{t.stat}</span>
        </div>
      </div>
    </div>
  );
  return live ? (
    <Link href={t.href!} className="group block transition-transform hover:-translate-y-0.5">{body}</Link>
  ) : (
    <div className="opacity-90">{body}</div>
  );
}

export default function FreeToolsPage() {
  return (
    <div className="h-full w-full overflow-y-auto bg-[#F7F7F8] px-4 py-8 sm:px-8">
      <div className="mx-auto max-w-5xl">
        <h1 className="text-2xl font-semibold text-gray-900">Free tools</h1>
        <p className="mt-1 text-sm text-gray-500">Small tools that run on our own server. No credits.</p>
        <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {TOOLS.map((t) => <Card key={t.name} t={t} />)}
        </div>
      </div>
    </div>
  );
}
