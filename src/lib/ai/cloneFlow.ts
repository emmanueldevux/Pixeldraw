// ============================================================
// MakeSocial — Clone Flow (primary image-prompt path)
// A reference-first prompt builder: Gemini studies ONE reference image's
// visual psychology and emits 10 structured JSON "clone" prompts, we take the
// best, and flatten it to a compact prose prompt for Flow (Nano Banana).
//
// Locks (reproduced from the reference): layout/composition, typography
// treatment, material/texture/lighting.
// Adapts to the brand: colours (brand palette) + all new copy.
// Never reproduces any text, @handle or watermark from the reference.
//
// Falls back to prepareForFlow (the previous path, now the backup) on any
// failure, or when there is no reference image. Toggle off with CLONE_FLOW=0.
// ============================================================

import type { StyleGuideData } from "@/types";
import { getGeminiTextClient, geminiTextConfigured } from "./providers/geminiText";

export type PreparedFlow = { prompt: string; reference: string | null; structured: boolean; trace: string };

/** The clone flow is the primary path when Gemini is configured and not turned off. */
export function cloneFlowEnabled(): boolean {
  return process.env.CLONE_FLOW !== "0" && geminiTextConfigured();
}

function aspectFromSize(size: string | undefined): string {
  const m = /^(\d+)x(\d+)$/.exec(size || "");
  if (!m) return "1:1";
  const w = +m[1], h = +m[2];
  const r = w / h;
  const opts: Record<string, number> = { "1:1": 1, "4:5": 0.8, "9:16": 9 / 16, "16:9": 16 / 9, "3:4": 0.75, "2:3": 2 / 3 };
  return Object.keys(opts).reduce((best, k) => (Math.abs(opts[k] - r) < Math.abs(opts[best] - r) ? k : best), "1:1");
}

function brandColourLine(sg: Partial<StyleGuideData> | null | undefined): string {
  if (!sg) return "";
  const pairs: [string, string | null | undefined][] = [
    ["primary", sg.primaryColor], ["secondary", sg.secondaryColor],
    ["accent", sg.accentColor], ["background", sg.backgroundColor],
  ];
  return pairs.filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(", ");
}

/** Pull the first JSON array out of a model reply (tolerant of ```json fences and prose around it). */
function parseCandidates(raw: string): Record<string, unknown>[] {
  let s = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
  const start = s.indexOf("[");
  const end = s.lastIndexOf("]");
  if (start !== -1 && end > start) s = s.slice(start, end + 1);
  try {
    const parsed = JSON.parse(s);
    if (Array.isArray(parsed)) return parsed.filter((x) => x && typeof x === "object");
  } catch {
    /* fall through */
  }
  return [];
}

/** Turn the chosen candidate into one compact prose prompt for Flow. */
function flattenCandidate(c: Record<string, unknown>, colourLine: string): string {
  const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
  const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

  // Prefer the model's own flattened prose field if it gave one and it's substantial.
  const given = str(c.prompt) || str(c.final_prompt) || str(c.image_prompt);
  if (given.length > 200) {
    return `${given}\n\nUse only these brand colours: ${colourLine || "as briefed"}. Reproduce the reference's layout, typography and material/lighting, but do NOT reproduce any text, @handle, username or watermark from the reference — render only the copy named above. No logo.`;
  }

  // Otherwise assemble from the brackets.
  const typo = obj(c.typography);
  const text = obj(c.text);
  const parts = [
    str(c.subject) || str(c.concept),
    str(c.layout) && `Layout: ${str(c.layout)}`,
    (str(typo.headline) || str(typo.body) || str(typo.hierarchy)) &&
      `Typography: ${[str(typo.headline) && `headline ${str(typo.headline)}`, str(typo.body) && `body ${str(typo.body)}`, str(typo.hierarchy)].filter(Boolean).join("; ")}`,
    str(c.material_lighting) && `Material & lighting: ${str(c.material_lighting)}`,
    `Colours: use only ${colourLine || "the brand palette"}; ignore the reference's colours.`,
    (str(text.headline) || str(text.subline) || str(text.cta)) &&
      `Text to render verbatim: ${[str(text.headline) && `headline "${str(text.headline)}"`, str(text.subline) && `subline "${str(text.subline)}"`, str(text.cta) && `CTA "${str(text.cta)}"`].filter(Boolean).join(", ")}.`,
    str(c.details) && `Details: ${str(c.details)}`,
    `Reproduce the reference's layout, typography and material/lighting, but do NOT reproduce any text, @handle, username or watermark from it. No logo.`,
  ].filter(Boolean);
  return parts.join(" ");
}

const SYSTEM = `You are an elite advertising art director and visual psychologist. You are given ONE reference image (an ad or social post whose look the user loves) and a brief for a different brand.

First, silently analyse the reference's psychology and craft:
- composition & layout (where blocks sit, grid, spacing, focal flow)
- typography treatment (case, weight, hierarchy, feel)
- material / texture / lighting (finish, shadows, depth)
- what makes it stop the scroll and read as premium

Then output a JSON ARRAY of exactly 10 "clone" prompts, BEST FIRST, that recreate that visual style for the brief's brand.

RULES for every candidate:
- LOCK to the reference: layout/composition, typography treatment, material/texture/lighting. Reproduce these faithfully.
- ADAPT to the brand: use ONLY the brand colours given in the brief (never the reference's colours), and write NEW copy for the brief's topic.
- NEVER reproduce any text, headline, @handle, username, logo or watermark from the reference. The reference is for visual style only.
- Keep copy within any limits the brief gives; plain, on-brand language.

Each array item is a JSON object with EXACTLY these keys:
{
  "concept": "<the idea for this specific candidate, one line>",
  "layout": "<LOCKED from reference: structure + where each block sits>",
  "subject": "<the main visual/scene for this brand's topic>",
  "typography": { "headline": "<case/weight/size>", "body": "<case/weight>", "hierarchy": "<relationship>" },
  "material_lighting": "<LOCKED: finish, texture, lighting, shadows>",
  "colors": { "primary": "#...", "accent": "#...", "text": "#..." },
  "text": { "headline": "<new copy>", "subline": "<new copy>", "cta": "<new copy or empty>" },
  "details": "<premium touches: dividers, whitespace, label plates, etc.>",
  "prompt": "<a single compact PROSE paragraph (max ~800 chars) that an image model can draw directly: subject, locked layout, locked typography, locked material/lighting, the brand colours by hex, and the verbatim text in quotes>"
}

Output ONLY the JSON array. No markdown, no commentary.`;

export async function prepareForFlowClone(request: {
  prompt: string;
  size: string;
  referenceImages?: string[];
  styleGuide?: Partial<StyleGuideData> | null;
  platform?: string;
  brandName?: string | null;
  productImage?: string | null;
}): Promise<PreparedFlow> {
  const refs = request.referenceImages || [];
  if (refs.length === 0) throw new Error("clone flow needs a reference image");

  const reference = refs[0]; // FULL COLOUR — no desaturation (clone the real look)
  const colourLine = brandColourLine(request.styleGuide);
  const aspect = aspectFromSize(request.size);

  const brief = [
    `Brand: ${request.brandName || "the brand"}`,
    `Platform / aspect: ${request.platform || "social"} (${aspect})`,
    `Brand colours (use ONLY these): ${colourLine || "not specified — infer a tasteful palette"}`,
    `Request / topic: ${request.prompt}`,
  ].join("\n");

  const client = getGeminiTextClient();
  const r = await client.chat.completions.create({
    model: process.env.OPENAI_CHAT_MODEL || "gpt-4o-mini", // ignored by the Gemini adapter
    temperature: 0.85,
    max_tokens: 8000,
    messages: [
      { role: "system", content: SYSTEM },
      {
        role: "user",
        content: [
          { type: "text", text: `${brief}\n\nStudy the attached reference and return the JSON array of 10 clone prompts now, best first.` },
          { type: "image_url", image_url: { url: reference } },
        ],
      },
    ],
  } as unknown as Parameters<ReturnType<typeof getGeminiTextClient>["chat"]["completions"]["create"]>[0]);

  const raw = (r as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content || "";
  const candidates = parseCandidates(raw);
  if (candidates.length === 0) throw new Error("clone flow: could not parse any JSON candidates from Gemini");

  const best = candidates[0];
  const prompt = flattenCandidate(best, colourLine);
  if (prompt.length < 60) throw new Error("clone flow: chosen candidate produced an empty prompt");

  const conceptStr = typeof best.concept === "string" ? best.concept : "";
  const trace = [
    `Clone flow (primary): Gemini studied the reference and produced ${candidates.length} candidate(s); used #1.`,
    conceptStr && `Concept: ${conceptStr}`,
    `Locked from reference: layout, typography, material/lighting. Brand colours: ${colourLine || "inferred"}. Reference text/handle/watermark excluded.`,
    `Reference sent to Flow in full colour.`,
  ].filter(Boolean).join("\n");

  return { prompt, reference, structured: true, trace };
}
