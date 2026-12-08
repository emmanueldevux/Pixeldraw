// ============================================================
// MakeSocial — Style Flow (the only image-prompt path for Flow / Nano Banana)
// 1. Gemini studies ONE reference image's psychology and writes 10 JSON prompts that clone it 1:1 for the brand.
// 2. We take #1 and flatten it, in a FIXED sentence order, to one prose prompt for Flow.
// No fallback prompt writer: if Gemini fails (after trying every Gemini model) the error is shown.
// ============================================================

import type { StyleGuideData } from "@/types";
import { getGeminiTextClient } from "./providers/geminiText";

export type PreparedFlow = { prompt: string; reference: string | null; structured: boolean; trace: string };

const ASPECTS: Record<string, { r: number; label: string }> = {
  "1:1": { r: 1, label: "1:1 (1080x1080)" },
  "4:5": { r: 0.8, label: "4:5 (1080x1350)" },
  "9:16": { r: 9 / 16, label: "9:16 (1080x1920)" },
  "16:9": { r: 16 / 9, label: "16:9 (1920x1080)" },
};
function aspectLabel(size: string | undefined): string {
  const m = /^(\d+)x(\d+)$/.exec(size || "");
  const r = m ? +m[1] / +m[2] : 1;
  const k = Object.keys(ASPECTS).reduce((b, x) => (Math.abs(ASPECTS[x].r - r) < Math.abs(ASPECTS[b].r - r) ? x : b), "1:1");
  return ASPECTS[k].label;
}

function brandBlock(sg: Partial<StyleGuideData> | null | undefined, brandName?: string | null): string {
  const lines: string[] = [`Brand name: ${brandName || "the brand"}`];
  if (sg) {
    const cols = [["primary", sg.primaryColor], ["secondary", sg.secondaryColor], ["accent", sg.accentColor], ["background", sg.backgroundColor]]
      .filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(", ");
    if (cols) lines.push(`Brand colours (use these, not the reference's): ${cols}`);
    const fonts = [sg.headingFont && `headings ${sg.headingFont}`, sg.bodyFont && `body ${sg.bodyFont}`].filter(Boolean).join(", ");
    if (fonts) lines.push(`Brand fonts: ${fonts}`);
    if (sg.tone) lines.push(`Tone: ${sg.tone}`);
    if (sg.extraNotes) lines.push(`About the brand: ${sg.extraNotes.slice(0, 800)}`);
    if (sg.rawMarkdown) lines.push(`Brand guide: ${sg.rawMarkdown.slice(0, 1200)}`);
    const e = sg.ecommerce;
    if (e?.enabled && (e.productName || e.productDescription)) lines.push(`Product: ${[e.productName, e.productDescription].filter(Boolean).join(" - ")}`);
    if (sg.language) lines.push(`On-image language: ${sg.language}`);
  }
  return lines.join("\n");
}

function parseCandidates(raw: string): Record<string, any>[] {
  let s = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
  const a = s.indexOf("["), b = s.lastIndexOf("]");
  if (a !== -1 && b > a) s = s.slice(a, b + 1);
  try {
    const p = JSON.parse(s);
    if (Array.isArray(p)) return p.filter((x) => x && typeof x === "object");
  } catch { /* fall through */ }
  return [];
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Step 2: JSON -> one prose prompt, always in this order. */
export function flattenStyleJson(c: Record<string, any>, aspect: string): string {
  const bg = str(c.background?.description) || str(c.background);
  const h = c.headline || {}, sub = c.subtitle || {}, hero = c.hero || {};
  const out: string[] = [];
  out.push(`A ${aspect} social media graphic${bg ? ` on ${bg}` : ""}${str(c.art_direction) ? ` with ${str(c.art_direction)}` : ""}.`);
  if (str(h.text)) {
    let s = `${str(h.placement) || "At the top"}, ${/^(a|an)\s/i.test(str(h.style)) ? str(h.style) : `a ${str(h.style) || "bold"}`} headline reads "${str(h.text)}"`;
    if (str(sub.text)) s += `, paired beneath it with ${/^(a|an)\s/i.test(str(sub.style)) ? str(sub.style) : `a ${str(sub.style) || "smaller"}`} subtitle reading "${str(sub.text)}"`;
    out.push(s + ".");
  }
  if (str(hero.description)) out.push(`${str(hero.placement) || "Occupying the lower half"} is ${str(hero.description)}.`);
  const els: any[] = Array.isArray(c.surrounding_elements) ? c.surrounding_elements : [];
  const elText = els.map((e) => (typeof e === "string" ? e : [str(e?.description), str(e?.position)].filter(Boolean).join(" ")))
    .filter(Boolean);
  const sig = str(c.signature?.text) ? `a ${str(c.signature?.position) || "bottom-center"} signature reading "${str(c.signature.text)}"${str(c.signature?.tagline) ? ` with the tagline "${str(c.signature.tagline)}"` : ""}` : "";
  const around = [...elText, sig].filter(Boolean);
  if (around.length) out.push(`Around the subject are ${around.join(", ")}.`);
  out.push(str(c.spacing) || "Clean spacing, balanced layout, and crisp typography.");
  return out.join(" ");
}

const SYSTEM = `You are an elite art director and visual psychologist. You get ONE reference image and a brief for a brand.

Silently analyse the reference's psychology and craft: why it stops the scroll, the layout, the type treatment, the hero subject's role, the material and lighting.

Then output a JSON ARRAY of exactly 10 prompts, BEST FIRST, that clone the reference's STYLE and LAYOUT for the brand. Rules:

SUBJECT RULE — MOST IMPORTANT, READ CAREFULLY:
Every object, product, animal, person, screen, card, bottle, prop, device, and visual element in the output must come ONLY from the user's text and brand. The reference tells you the LAYOUT (where things sit, how big, the angle, the lighting, the spacing) but NEVER what the things are. Pretend you cannot see what the objects in the reference are — you can only see their shapes, positions, and lighting.
Example: if the reference shows an Amazon listing card with a bottle and a phone with a checklist, but the user's text is about a phone brand — show ONLY the phone brand's product. No Amazon card, no bottle, no checklist, no "CHECK THIS" pill. Those are reference objects and must NEVER appear.
Example: if the reference shows a dog but the user's text is about cats — show ONLY cats. Zero dogs.

- Keep the reference's layout grid, composition, typography TREATMENT (not the actual words), and lighting style exactly.
- Across the 10, vary only how the user's own subject is shown (angle, pose, treatment). Never swap in a different subject.
- Replace the reference's colours with the brand colours (write hex codes in the descriptions).
- FONT RULE: match the reference's font style 1:1. If the reference uses a bold grotesque sans-serif headline, write "bold grotesque sans-serif". If it uses a thin editorial serif, write "thin editorial serif". Copy the exact typographic treatment (weight, serif/sans-serif, case, spacing, style) from the reference. Do NOT substitute the brand fonts — the reference's font style is what we clone.
- Use the user's text verbatim for headline and subtitle. If the user gave no headline/subtitle text, invent one that fits the brand and topic — never copy text from the reference.
- Never copy any text, handle, logo or watermark from the reference image.
- Surrounding elements: only small GRAPHIC flourishes the reference has (accent lines, dividers, geometric shapes, frames) with either no text or brand-relevant text. No extra objects, animals or people from the reference. NEVER add page badges like "1/8", carousel arrows, or "Swipe" text. This is a SINGLE static image, never a carousel. NEVER draw a logo or brand icon.
- signature: set to null UNLESS the user's text explicitly contains a signature or tagline to display. If the user wrote no signature or tagline, it MUST be null. Never invent one. "Swipe for …" is NEVER a valid signature — this is a single image, not a carousel.
- tagline inside signature: must be actual display text, not a style description. "Medium weight text" or "Bold sans-serif" are style notes, not taglines — never put those in the tagline field.

Each item is a JSON object with EXACTLY:
{
 "concept": "one line",
 "background": { "description": "e.g. a warm ivory background (#...)" },
 "art_direction": "e.g. classical editorial art direction",
 "headline": { "placement": "At the top, centered", "style": "oversized black editorial serif", "text": "..." },
 "subtitle": { "style": "smaller uppercase monospaced", "text": "..." },
 "hero": { "placement": "Occupying the lower half", "description": "the user's subject, in the reference's hero placement, scale and lighting style" },
 "surrounding_elements": [ { "description": "a small \"Label\" with a curved dashed arrow", "position": "on the left" } ],
 "signature": { "text": "...", "position": "bottom-center", "tagline": "..." } or null,
 "spacing": "Clean spacing, balanced layout, and crisp typography."
}
Output ONLY the JSON array.`;

export async function prepareForFlowStyle(request: {
  prompt: string;
  size?: string;
  referenceImages?: string[];
  styleGuide?: Partial<StyleGuideData> | null;
  platform?: string;
  brandName?: string | null;
}): Promise<PreparedFlow> {
  const reference = request.referenceImages?.[0];
  if (!reference) throw new Error("Style flow needs a reference image. Pick or upload one.");
  const aspect = aspectLabel(request.size);

  const brief = `${brandBlock(request.styleGuide, request.brandName)}\nPlatform: ${request.platform || "social"}\nAspect: ${aspect}\n\nUser's text and request:\n${request.prompt}`;
  const client = getGeminiTextClient();
  const r = await client.chat.completions.create({
    model: "ignored",
    temperature: 0.8,
    max_tokens: 8000,
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: [
        { type: "text", text: `${brief}\n\nReturn the JSON array of 10 now, best first.` },
        { type: "image_url", image_url: { url: reference } },
      ] },
    ],
  } as unknown as Parameters<typeof client.chat.completions.create>[0]);

  const raw = (r as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content || "";
  const cands = parseCandidates(raw);
  if (!cands.length) throw new Error("Style flow: Gemini did not return usable JSON. Try again.");

  // Post-process: fix common Gemini rule violations before flattening
  const best = cands[0];
  // Always strip "swipe", "1/", "slide", "carousel" from signature — this is a single ad, never a carousel
  if (best.signature) {
    const sigText = str(best.signature.text).toLowerCase();
    if (sigText.includes("swipe") || sigText.includes("1/") || sigText.includes("slide") || sigText.includes("carousel")) {
      best.signature = null;
    }
  }
  // Strip taglines that are style descriptions, not actual text
  if (best.signature?.tagline) {
    const tl = str(best.signature.tagline).toLowerCase();
    if (/^(medium|bold|light|thin|regular|heavy|italic|semi)\s*(weight|sans|serif|mono|text)/i.test(tl) || tl.length < 4) {
      delete best.signature.tagline;
    }
  }

  const prompt = flattenStyleJson(best, aspect);
  if (prompt.length < 80) throw new Error("Style flow: the chosen prompt came back empty. Try again.");
  const trace = `Style flow: Gemini wrote ${cands.length} JSON prompts from the reference; used #1.\nConcept: ${str(cands[0].concept)}\nJSON #1:\n${JSON.stringify(cands[0], null, 1)}`;
  return { prompt, reference, structured: true, trace };
}
