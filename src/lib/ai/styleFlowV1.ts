// ============================================================
// MakeSocial — Style Flow V1 (the psychology clone flow)
//
// 1. Build a one-line brand description from brand settings.
// 2. Send to Gemini: "Analyze the psychology + create 10 JSON prompts
//    that clone this image 1:1 for [brand description]. Fill this template: {...}"
//    — Gemini gets the exact JSON skeleton so it knows exactly how to structure output.
// 3. Take JSON #1, inject real brand colors + exact ad text from the user's prompt.
// 4. Flatten to a long, detailed paragraph (matches the proven prose style).
// 5. Send prose to Flow worker.
//    FLOW1_ATTACH_REFERENCE=true → also send reference to Flow. Default: false.
// ============================================================

import type { StyleGuideData } from "@/types";
import { getGeminiTextClient } from "./providers/geminiText";
import { getClient as getOpenAIClient } from "./providers/openai";
import type { PreparedFlow } from "./styleFlow";

export type { PreparedFlow };

// ── JSON skeleton — Gemini fills every "--" with real content ──────────────
const SKELETON = `{
  "title": "--",
  "reference_image": "--",
  "canvas": "--",
  "product": "--",
  "headline": "--",
  "eyebrow": "--",
  "subtitle": "--",
  "background": "--",
  "accent": "--",
  "hero": {
    "position": "--",
    "size": "--",
    "render": "--",
    "lighting": "--",
    "shadow": "--"
  },
  "composition": {
    "headline": "--",
    "arc": "--",
    "comparison": "--",
    "eyebrow": "--",
    "footer": "--"
  },
  "before_card": "--",
  "after_card": "--",
  "style": "--",
  "font": "--",
  "reference_priority": "--",
  "negative_prompt": "--"
}`;

// ── Build a short brand description for the first line ────────────────────
function brandDescription(sg: Partial<StyleGuideData> | null | undefined, brandName?: string | null): string {
  const name = brandName || "this brand";
  const about = sg?.extraNotes?.slice(0, 200).trim() || sg?.tone?.trim() || "";
  const product = sg?.ecommerce?.productName?.trim() || "";
  const topic = [product, about].filter(Boolean).join(" — ").slice(0, 200);
  return topic ? `${name} — ${topic}` : name;
}

// ── Build a compact brand block so Gemini knows colors to use ─────────────
function brandContext(sg: Partial<StyleGuideData> | null | undefined, brandName?: string | null): string {
  const lines: string[] = [];
  if (brandName) lines.push(`Brand: ${brandName}`);
  if (sg?.primaryColor) lines.push(`Primary color: ${sg.primaryColor}`);
  if (sg?.secondaryColor) lines.push(`Text color: ${sg.secondaryColor}`);
  if (sg?.accentColor) lines.push(`Accent color: ${sg.accentColor}`);
  if (sg?.backgroundColor) lines.push(`Background color: ${sg.backgroundColor}`);
  // Font intentionally excluded — Gemini reads it from the reference image
  if (sg?.language) lines.push(`Language: ${sg.language}`);
  const e = sg?.ecommerce;
  if (e?.enabled && (e.productName || e.productDescription))
    lines.push(`Product: ${[e.productName, e.productDescription].filter(Boolean).join(" — ")}`);
  return lines.join("\n");
}

// ── Parse Tag / Headline / Subline / accent words from ad prompt ──────────
function parseAdFields(prompt: string) {
  const lines = prompt.split("\n");
  const get = (key: string) => {
    const line = lines.find((l) => new RegExp(`^\\s*${key}\\s*:`, "i").test(l));
    return line ? line.replace(new RegExp(`^\\s*${key}\\s*:\\s*`, "i"), "").trim() : undefined;
  };
  const tag = get("tag") || get("eyebrow");
  const headline = get("headline");
  const subline = get("subline") || get("subtitle") || get("sub");
  const accentMatch =
    prompt.match(/\(?\s*accent\s+["']([^"']+)["']\s*\)?/i) ||
    prompt.match(/accent\s*:\s*["']([^"']+)["']/i);
  const accentWords = accentMatch ? [accentMatch[1]] : undefined;
  return { tag, headline, subline, accentWords };
}

// ── JSON parser ───────────────────────────────────────────────────────────
function parseCandidates(raw: string): Record<string, any>[] {
  let s = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
  const a = s.indexOf("["), b = s.lastIndexOf("]");
  if (a !== -1 && b > a) {
    try {
      const p = JSON.parse(s.slice(a, b + 1));
      if (Array.isArray(p)) return p.filter((x) => x && typeof x === "object");
    } catch { /* fall through */ }
  }
  const oa = s.indexOf("{"), ob = s.lastIndexOf("}");
  if (oa !== -1 && ob > oa) {
    try { return [JSON.parse(s.slice(oa, ob + 1))]; } catch { /* fall through */ }
  }
  return [];
}

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

// ── Flatten JSON → long detailed prose (matches proven paragraph style) ───
export function flattenV1Json(c: Record<string, any>): string {
  const parts: string[] = [];
  const bg = str(c.background);
  const accent = str(c.accent);
  const textColor = str(c.text_color);
  const canvas = str(c.canvas);
  const style = str(c.style);
  const title = str(c.title) || str(c.headline);
  const product = str(c.product);
  const eyebrow = str(c.eyebrow);
  const headline = str(c.headline);
  const subtitle = str(c.subtitle);
  const accentWords: string[] = Array.isArray(c.accent_words) ? c.accent_words : c.accent_words ? [str(c.accent_words)] : [];
  const hero = c.hero && typeof c.hero === "object" ? c.hero : {};
  const comp = c.composition && typeof c.composition === "object" ? c.composition : {};

  // ── Opening: canvas + background + typography + accent + style ──
  const bgDesc = bg ? `${bg} background` : "a light background";
  const typographyDesc = textColor ? `${textColor} typography` : "dark typography";
  const accentDesc = accent ? `${accent} accents` : "vivid accents";
  const canvasDesc = canvas ? `${canvas} ` : "";
  const styleDesc = style ? `, styled as ${style}` : "";
  parts.push(`A premium ${canvasDesc}${title ? title.toLowerCase() + " " : ""}poster on a ${bgDesc} with ${typographyDesc} and ${accentDesc}${styleDesc}.`);

  // ── Font ──
  if (c.font) parts.push(`Typography uses ${str(c.font)}.`);

  // ── Eyebrow / sparkle ──
  if (eyebrow && str(comp.eyebrow)) {
    parts.push(`${str(comp.eyebrow)}, reading "${eyebrow}"${accentWords.length ? `, with "${accentWords.join(", ")}" highlighted in ${accent || "accent color"}` : ""}.`);
  } else if (eyebrow) {
    parts.push(`An eyebrow label reads "${eyebrow}"${accentWords.length ? `, with "${accentWords.join(", ")}" highlighted in ${accent || "accent color"}` : ""}.`);
  }

  // ── Headline + subtitle ──
  if (headline && str(comp.headline)) {
    let s = `${str(comp.headline)}, a ${str(hero.render) ? "bold" : "large oversized"} headline reads "${headline}"`;
    if (accentWords.length) s += `, with "${accentWords.join(", ")}" highlighted in ${accent || "accent color"} and the remaining words in ${textColor || "black"}`;
    if (subtitle) s += `, paired beneath it with a smaller subtitle reading "${subtitle}"`;
    parts.push(s + ".");
  } else if (headline) {
    let s = `The headline reads "${headline}"`;
    if (subtitle) s += ` with subtitle "${subtitle}"`;
    parts.push(s + ".");
  }

  // ── Hero product ──
  if (product || str(hero.render)) {
    const heroPos = str(hero.position) || "Occupying the right half";
    const heroSize = str(hero.size) ? `${hero.size}, ` : "";
    const heroRender = str(hero.render) || "photorealistic rendering";
    const heroLighting = str(hero.lighting);
    const heroShadow = str(hero.shadow);
    let s = `${heroPos} as the dominant visual element is ${heroSize}${heroRender}`;
    if (product) s += ` of ${product}`;
    if (heroLighting || heroShadow) s += ` under ${[heroLighting, heroShadow].filter(Boolean).join(" with a ")}`;
    parts.push(s + ".");
  }

  // ── Composition details: arc, comparison, footer ──
  if (str(comp.arc)) parts.push(`Behind the hero product, ${str(comp.arc)}.`);
  if (str(comp.comparison)) {
    let s = `${str(comp.comparison)}`;
    if (c.before_card || c.after_card) {
      s += `: a "BEFORE" version showing ${str(c.before_card) || "a basic listing"}, paired with an "AFTER" version showing ${str(c.after_card) || "an enhanced listing"}`;
    }
    parts.push(s + ".");
  } else {
    if (c.before_card) parts.push(`Before: ${str(c.before_card)}.`);
    if (c.after_card) parts.push(`After: ${str(c.after_card)}.`);
  }
  if (str(comp.footer)) parts.push(`${str(comp.footer)}.`);

  // ── Reference priority / visual fidelity ──
  if (c.reference_priority) parts.push(`${str(c.reference_priority)}.`);

  // ── Safe zone — always appended ──
  parts.push(`CRITICAL: Every word, label, logo, and UI element must be FULLY VISIBLE and completely within the canvas bounds. Keep all text and elements at least 6% from every edge. Nothing may bleed off or be clipped at any edge.`);

  // ── Closing: hierarchy + negative prompt ──
  const neg = str(c.negative_prompt);
  const baseNeg = "do not design or generate any logo, do not invent brand marks or icons — the logo will be placed separately";
  const fullNeg = [baseNeg, neg].filter(Boolean).join(", ");
  const closing = `Clean, legible typography and balanced hierarchy led by the headline, then the hero product, then the supporting elements`;
  parts.push(`${closing} — avoiding ${fullNeg}.`);

  return parts.join(" ").trim();
}

// ── Main export ───────────────────────────────────────────────────────────
export async function prepareForFlowStyleV1(request: {
  prompt: string;
  size?: string;
  referenceImages?: string[];
  styleGuide?: Partial<StyleGuideData> | null;
  platform?: string;
  brandName?: string | null;
}): Promise<PreparedFlow> {
  const reference = request.referenceImages?.[0] || null;
  console.log("[V1] REFERENCE image for analysis:", reference ? (/^https?:\/\//.test(reference) ? reference : "(uploaded data image, URL logged below after upload)") : "none");
  const sg = request.styleGuide;
  const desc = brandDescription(sg, request.brandName);
  const ctx = brandContext(sg, request.brandName);

  // ── The proven Gemini prompt ──────────────────────────────────────────
  const userPrompt = [
    `Analyze the psychology + create 5 JSON prompts that clone this image 1:1 for [${desc}].`,
    `Add the JSON prompt to the template:`,
    SKELETON,
    "",
    ...(ctx ? [`Brand context (use these colors and details):\n${ctx}`, ""] : []),
    `Ad request (use this exact copy):\n${request.prompt}`,
    "",
    "Return a JSON array of exactly 3 filled concepts, best first.",
    "Replace every \"--\" with real content. Output ONLY the JSON array.",
    "",
    "FIELD RULES — read carefully before filling each field:",
    "",
    "HEADLINE / EYEBROW / SUBTITLE: These must be the EXACT verbatim copy text that appears on the image. The value is placed directly as rendered text. Never describe the headline — write it.",
    "  Bad: \"A bold stacked headline announcing the product launch.\"",
    "  Good: \"Find Your 2027 Amazon Product Idea\"",
    "  Bad: \"Small uppercase label above the headline.\"",
    "  Good: \"AMAZON SALES DROPPED?\"",
    "",
    "ALL OTHER FIELDS (background, accent, hero.*, composition.*, before_card, after_card, style, etc.): Write a full, rich descriptive sentence — the way a senior art director briefs a designer. Be specific: exact positions, hex colors, materials, lighting quality, shadow type, how elements bleed off edges, card angles, arrow details, ring thickness.",
    "  Bad: \"Circular ring behind product.\"",
    "  Good: \"A thick oversized vivid orange circular ring extends beyond the top-right and lower-right canvas edges, sitting behind the hero product to create depth and frame the composition.\"",
    "",
    "HERO.RENDER: Study the reference image. If the product is a photo or 3D render → 'Photorealistic premium studio product rendering, preserving exact brand identity, colors, geometry, proportions, and material textures'. If flat vector → 'Flat vector illustration with crisp clean shapes'. Never default to illustration if the reference shows photography.",
    "STYLE: Describe the exact visual treatment cloned from the reference — e.g. 'Luxury technology advertising combined with modern editorial graphic design'. Clone it, don't invent.",
    "FONT: Identify the exact headline font family from the reference image — e.g. 'Nunito', 'Bebas Neue', 'Montserrat'. Write just the font name.",
    "COMPOSITION.HEADLINE: Describe the exact layout position and treatment of the headline block — e.g. 'Large stacked typography occupying upper-left and middle-left.'",
    "COMPOSITION.ARC: Describe the background graphic element behind the hero — e.g. 'Thick oversized orange circular ring behind the hero product.'",
    "COMPOSITION.EYEBROW: Describe the eyebrow treatment — e.g. 'Orange four-point sparkle and small Before vs After label in the top-left.'",
    "BEFORE_CARD / AFTER_CARD: Describe the actual card content and visual difference specifically.",
  ].join("\n");

  // V1 JSON analysis: try GPT-4o first (reliable vision + JSON), fall back to Gemini.
  const userContent: any = reference
    ? [
        { type: "text", text: userPrompt },
        { type: "image_url", image_url: { url: reference } },
      ]
    : userPrompt;

  let raw = "";
  const openaiKey = process.env.OPENAI_API_KEY;
  if (openaiKey) {
    try {
      const oai = getOpenAIClient();
      const model = process.env.V1_ANALYSIS_MODEL || "gpt-4o";
      console.log(`[V1] Using OpenAI ${model} for JSON analysis`);
      const oaiRes = await oai.chat.completions.create({
        model,
        temperature: 0.75,
        max_tokens: 8192,
        messages: [{ role: "user", content: userContent }],
      });
      raw = oaiRes.choices?.[0]?.message?.content || "";
    } catch (err: any) {
      console.error("[V1] OpenAI failed, falling back to Gemini:", err?.message || err);
    }
  }

  if (!raw) {
    console.log("[V1] Using Gemini for JSON analysis");
    const geminiClient = getGeminiTextClient(process.env.V1_ANALYSIS_MODEL || "gemini-3.8-flash");
    const geminiRes = await geminiClient.chat.completions.create({
      model: "ignored",
      temperature: 0.75,
      max_tokens: 8192,
      messages: [{ role: "user", content: userContent }],
    } as unknown as Parameters<typeof geminiClient.chat.completions.create>[0]);
    raw = (geminiRes as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content || "";
  }

  if (!raw) console.error("[V1] Both OpenAI and Gemini returned empty response");
  else console.log("[V1] Raw response (first 500 chars):", raw.slice(0, 500));
  const cands = parseCandidates(raw);
  if (!cands.length) throw new Error("Style flow V1: Gemini did not return usable JSON. Try again.");

  const best = cands[0];

  // ── Override with real brand values — Gemini's guesses cannot win ───────
  if (sg?.backgroundColor) best.background = sg.backgroundColor;
  if (sg?.accentColor) best.accent = sg.accentColor;
  if (sg?.primaryColor) best.primary_color = sg.primaryColor;
  if (sg?.secondaryColor) best.text_color = sg.secondaryColor;
  // Font not overridden — Gemini identifies it from the reference image

  // Override with exact ad text from user's prompt
  const adFields = parseAdFields(request.prompt);
  if (adFields.tag) best.eyebrow = adFields.tag;
  if (adFields.headline) best.headline = adFields.headline;
  if (adFields.subline) {
    // Strip "Swipe" fragments — single ad, never carousel
    const cleaned = adFields.subline.replace(/swipe\s*(for\s*)?/gi, "").trim();
    if (cleaned) best.subtitle = cleaned;
  }
  if (adFields.accentWords?.length) best.accent_words = adFields.accentWords;

  // Set canvas from request size if not set
  if (!best.canvas && request.size) best.canvas = request.size;

  // The model invents a placeholder URL here (e.g. example.com/reference.jpg). Put the real one in, or drop it.
  if (reference && /^https?:\/\//.test(reference)) best.reference_image = reference;
  else delete best.reference_image;

  // ── Flatten to long detailed prose ───────────────────────────────────────
  const prompt = flattenV1Json(best);
  if (prompt.length < 60) throw new Error("Style flow V1: prompt came back too short. Try again.");

  const trace = [
    `Style flow V1 (psychology clone): Gemini wrote ${cands.length} JSON concepts; used #1.`,
    `Brand: ${desc}`,
    `JSON #1 (after overrides):\n${JSON.stringify(best, null, 2)}`,
  ].join("\n");

  // FLOW1_ATTACH_REFERENCE=true → pass reference to Flow worker too.
  // Default false: Gemini uses it, Flow does not receive it.
  const attachRef = process.env.FLOW1_ATTACH_REFERENCE === "true" ? reference : null;

  return { prompt, reference: attachRef, structured: true, trace, analyzedReference: reference };
}
