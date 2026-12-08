// ============================================================
// MakeSocial — Style Flow V1 (the psychology clone flow)
// 1. Gemini sees the reference image + "Analyze the psychology + create 10 JSON prompts
//    that clone this image 1:1 for [brand]."
// 2. We take JSON #1, flatten it to prose (dejson it), and send to Flow.
// 3. FLOW1_ATTACH_REFERENCE=true sends the reference to the Flow worker too.
//    Default: false — Gemini uses the reference but Flow does not receive it.
// ============================================================

import type { StyleGuideData } from "@/types";
import { getGeminiTextClient } from "./providers/geminiText";
import type { PreparedFlow } from "./styleFlow";

export type { PreparedFlow };

function brandBlock(sg: Partial<StyleGuideData> | null | undefined, brandName?: string | null): string {
  const lines: string[] = [];
  if (brandName) lines.push(`Brand: ${brandName}`);
  if (sg) {
    if (sg.primaryColor) lines.push(`Primary color: ${sg.primaryColor}`);
    if (sg.secondaryColor) lines.push(`Text color: ${sg.secondaryColor}`);
    if (sg.accentColor) lines.push(`Accent color: ${sg.accentColor}`);
    if (sg.backgroundColor) lines.push(`Background color: ${sg.backgroundColor}`);
    if (sg.headingFont) lines.push(`Heading font: ${sg.headingFont}`);
    if (sg.tone) lines.push(`Brand tone: ${sg.tone}`);
    if (sg.extraNotes) lines.push(`About the brand: ${sg.extraNotes.slice(0, 600)}`);
    const e = sg.ecommerce;
    if (e?.enabled && (e.productName || e.productDescription))
      lines.push(`Product: ${[e.productName, e.productDescription].filter(Boolean).join(" — ")}`);
    if (sg.language) lines.push(`Language: ${sg.language}`);
  }
  return lines.join("\n");
}

function parseCandidates(raw: string): Record<string, any>[] {
  let s = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
  const a = s.indexOf("["), b = s.lastIndexOf("]");
  if (a !== -1 && b > a) {
    try {
      const p = JSON.parse(s.slice(a, b + 1));
      if (Array.isArray(p)) return p.filter((x) => x && typeof x === "object");
    } catch { /* fall through */ }
  }
  // Single object fallback
  const oa = s.indexOf("{"), ob = s.lastIndexOf("}");
  if (oa !== -1 && ob > oa) {
    try { return [JSON.parse(s.slice(oa, ob + 1))]; } catch { /* fall through */ }
  }
  return [];
}

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/**
 * Flatten the V1 JSON (product-description style) to natural prose.
 * This is the "dejson" step — takes whatever structured JSON Gemini returns and
 * converts each field to sentences Flow can act on.
 */
export function flattenV1Json(c: Record<string, any>, aspect?: string): string {
  const parts: string[] = [];

  // Canvas / aspect
  const canvas = str(c.canvas) || (aspect ? aspect : "");
  const bg = str(c.background);
  const accent = str(c.accent);
  const style = str(c.style);
  const title = str(c.title) || str(c.headline);

  // Opening sentence: size + background + style
  const opener = [
    canvas && `A ${canvas} poster`,
    bg && `on ${bg} background`,
    accent && `with ${accent} accents`,
    style && `styled as ${style}`,
  ].filter(Boolean).join(", ");
  if (opener) parts.push(opener + ".");

  // Eyebrow / tag
  if (c.eyebrow) parts.push(`Eyebrow: "${str(c.eyebrow)}".`);

  // Headline + subtitle
  if (c.headline || title) {
    let h = `Headline: "${str(c.headline) || title}"`;
    if (c.subtitle) h += `. Subtitle: "${str(c.subtitle)}"`;
    parts.push(h + ".");
  }

  // Brand colors (guaranteed from post-process override)
  const extraColors: string[] = [];
  if (c.primary_color) extraColors.push(`primary ${str(c.primary_color)}`);
  if (c.text_color) extraColors.push(`text ${str(c.text_color)}`);
  if (extraColors.length) parts.push(`Brand colors: ${extraColors.join(", ")}.`);
  if (c.font) parts.push(`Font style: ${str(c.font)}.`);

  // Accent words / highlighted text
  if (c.accent_words) {
    const aw = Array.isArray(c.accent_words) ? c.accent_words.join(", ") : str(c.accent_words);
    if (aw) parts.push(`Highlight in accent color (${str(c.accent) || "accent"}): "${aw}".`);
  }

  // Hero product
  const hero = c.hero;
  if (hero && typeof hero === "object") {
    const heroParts = [
      hero.position && `Position: ${str(hero.position)}`,
      hero.size && `size ${str(hero.size)}`,
      hero.render ? str(hero.render) : (hero.description ? str(hero.description) : ""),
      hero.lighting && `Lighting: ${str(hero.lighting)}`,
      hero.shadow && `shadow: ${str(hero.shadow)}`,
    ].filter(Boolean);
    if (heroParts.length) parts.push(`Hero: ${heroParts.join(". ")}.`);
  } else if (typeof hero === "string" && hero) {
    parts.push(`Hero: ${hero}.`);
  }

  // Composition elements (each key becomes a sentence)
  const comp = c.composition;
  if (comp && typeof comp === "object") {
    const compParts = Object.entries(comp)
      .map(([k, v]) => typeof v === "string" && v.trim() ? `${k}: ${v.trim()}` : "")
      .filter(Boolean);
    if (compParts.length) parts.push(`Composition — ${compParts.join(". ")}.`);
  }

  // Before / After cards (ecommerce specific)
  if (c.before_card) parts.push(`Before card: ${str(c.before_card)}.`);
  if (c.after_card) parts.push(`After card: ${str(c.after_card)}.`);

  // Palette / colors if separate from background
  if (c.palette && typeof c.palette === "object") {
    const pal = Object.entries(c.palette).map(([k, v]) => `${k}: ${v}`).join(", ");
    if (pal) parts.push(`Palette — ${pal}.`);
  }

  // Lighting / depth / art direction if top-level
  if (c.lighting) parts.push(`Lighting: ${str(c.lighting)}.`);
  if (c.depth) parts.push(`Depth: ${str(c.depth)}.`);
  if (c.art_direction) parts.push(`Art direction: ${str(c.art_direction)}.`);

  // Surrounding elements
  if (Array.isArray(c.surrounding_elements) && c.surrounding_elements.length) {
    const els = c.surrounding_elements.map((e: any) =>
      typeof e === "string" ? e : [str(e?.description), str(e?.position)].filter(Boolean).join(" at ")
    ).filter(Boolean);
    if (els.length) parts.push(`Details: ${els.join("; ")}.`);
  }

  // Signature
  if (c.signature?.text) {
    parts.push(`Signature: "${str(c.signature.text)}"${c.signature.tagline ? ` — "${str(c.signature.tagline)}"` : ""}.`);
  }

  // Reference priority
  if (c.reference_priority) parts.push(str(c.reference_priority) + ".");

  // Spacing / layout
  if (c.spacing) parts.push(str(c.spacing) + ".");

  // Negative prompt
  if (c.negative_prompt) parts.push(`Avoid: ${str(c.negative_prompt)}.`);

  return parts.join(" ").trim();
}

/** Parse Tag/Headline/Subline/Accent from the user's ad request text. */
function parseAdFields(prompt: string): { tag?: string; headline?: string; subline?: string; accentWords?: string[] } {
  const lines = prompt.split("\n");
  const get = (key: string) => {
    const line = lines.find((l) => new RegExp(`^\\s*${key}\\s*:`, "i").test(l));
    return line ? line.replace(new RegExp(`^\\s*${key}\\s*:\\s*`, "i"), "").trim() : undefined;
  };
  const tag = get("tag") || get("eyebrow");
  const headline = get("headline");
  const subline = get("subline") || get("subtitle") || get("sub");

  // Parse accent words like (accent "Touch Ads") or accent: "Touch Ads"
  const accentMatch = prompt.match(/\(?\s*accent\s+["']([^"']+)["']\s*\)?/i)
    || prompt.match(/accent\s*:\s*["']([^"']+)["']/i);
  const accentWords = accentMatch ? [accentMatch[1]] : undefined;

  return { tag, headline, subline, accentWords };
}

export async function prepareForFlowStyleV1(request: {
  prompt: string;
  size?: string;
  referenceImages?: string[];
  styleGuide?: Partial<StyleGuideData> | null;
  platform?: string;
  brandName?: string | null;
}): Promise<PreparedFlow> {
  const reference = request.referenceImages?.[0] || null;
  const brand = brandBlock(request.styleGuide, request.brandName);
  const productName = request.brandName || "this brand";
  const sg = request.styleGuide;

  // The simple, high-performing prompt — Gemini does the psychology analysis
  const userPrompt = [
    `Analyze the psychology + create 10 JSON prompts that clone this image 1:1 for [${productName}].`,
    "",
    ...(brand ? [`Brand context:\n${brand}`, ""] : []),
    `Ad request:\n${request.prompt}`,
    "",
    "Return a JSON array of exactly 10 concept objects, best first.",
    "Each object should fully describe how to recreate the composition, lighting, hierarchy, and psychology of the reference — adapted for this brand's product.",
    "Include: title, canvas, product, headline, eyebrow, subtitle, background (hex), accent (hex), hero (position/size/render/lighting/shadow), composition (layout details), style, reference_priority, negative_prompt.",
    "Output ONLY the JSON array, no commentary.",
  ].join("\n");

  const client = getGeminiTextClient();

  const userContent: any = reference
    ? [
        { type: "text", text: userPrompt },
        { type: "image_url", image_url: { url: reference } },
      ]
    : userPrompt;

  const r = await client.chat.completions.create({
    model: "ignored",
    temperature: 0.75,
    max_tokens: 8000,
    messages: [{ role: "user", content: userContent }],
  } as unknown as Parameters<typeof client.chat.completions.create>[0]);

  const raw = (r as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content || "";
  const cands = parseCandidates(raw);
  if (!cands.length) throw new Error("Style flow V1: Gemini did not return usable JSON. Try again.");

  const best = cands[0];

  // ── Post-process: override with real brand values + exact user text ──
  // Gemini may rephrase or drop these; we guarantee them in the final prompt.
  const adFields = parseAdFields(request.prompt);

  // Brand colors → override whatever Gemini put
  if (sg?.backgroundColor) best.background = sg.backgroundColor;
  if (sg?.primaryColor) best.primary_color = sg.primaryColor;
  if (sg?.accentColor) best.accent = sg.accentColor;
  if (sg?.secondaryColor) best.text_color = sg.secondaryColor;
  if (sg?.headingFont) best.font = sg.headingFont;

  // User's exact ad text → override
  if (adFields.tag) best.eyebrow = adFields.tag;
  if (adFields.headline) best.headline = adFields.headline;
  if (adFields.subline) {
    // Strip "Swipe" fragments (single ad, never carousel)
    const cleaned = adFields.subline.replace(/swipe\s*(for\s*)?/gi, "").trim();
    if (cleaned) best.subtitle = cleaned;
  }
  if (adFields.accentWords?.length) best.accent_words = adFields.accentWords;

  const prompt = flattenV1Json(best, request.size);
  if (prompt.length < 40) throw new Error("Style flow V1: prompt came back too short. Try again.");

  const trace = [
    `Style flow V1 (psychology clone): Gemini wrote ${cands.length} JSON concepts; used #1.`,
    `Concept: ${str(best.title) || str(best.headline) || "(untitled)"}`,
    `JSON #1:\n${JSON.stringify(best, null, 2)}`,
  ].join("\n");

  // FLOW1_ATTACH_REFERENCE=true → send reference to Flow worker too.
  // Default: false — Gemini uses it but Flow does not receive it.
  const attachRef = process.env.FLOW1_ATTACH_REFERENCE === "true" ? reference : null;

  return { prompt, reference: attachRef, structured: true, trace };
}
