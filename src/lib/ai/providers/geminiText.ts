// ============================================================
// Gemini as the "prompt brain" (text + vision), free-tier friendly.
//
// The Nano Banana path builds its art-direction prompt with several small OpenAI chat calls
// (study the reference, pick a layout, pick a subject...). All of them only use
// `client.chat.completions.create({ messages, max_tokens, temperature })` and read
// `choices[0].message.content`. This adapter has exactly that shape, so it can be passed anywhere
// an OpenAI client is expected, and swapping back to OpenAI is a one-line env change
// (see PROMPT_BRAIN in prepareForFlow).
//
// Env: GEMINI_API_KEY (free key from Google AI Studio), GEMINI_TEXT_MODEL (comma-separated list; default gemini-3.5-flash-lite, gemini-3.1-flash-lite, gemini-3.5-flash).
// ============================================================

type Part = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
type Msg = { role: string; content: string | Part[] };

// Google retires models for new keys (gemini-2.5-flash already answers 404 "no longer available to new users"),
// so try a short list in order and remember the one that works. GEMINI_TEXT_MODEL can be a comma-separated list.
// Fallback order: 3.5-flash-lite first (cheapest), then older generations as capacity relief when 3.x is slammed.
const DEFAULT_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.5-flash", "gemini-3.8-flash", "gemini-1.5-flash"];
let workingModel: string | null = null;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export function geminiTextConfigured(): boolean {
  return !!process.env.GEMINI_API_KEY;
}

async function toInlineData(url: string): Promise<{ mime_type: string; data: string }> {
  const m = /^data:([^;,]+)?(?:;[^,]*)?;base64,([\s\S]*)$/.exec(url);
  if (m) {
    const mime = m[1] && /^image\//.test(m[1]) ? m[1] : "image/jpeg";
    return { mime_type: mime, data: m[2] };
  }
  if (!/^https?:\/\//i.test(url)) throw new Error("Gemini: unsupported image reference");
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Gemini: could not fetch the reference image (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_IMAGE_BYTES) throw new Error("Gemini: reference image is too large");
  const type = (res.headers.get("content-type") || "").split(";")[0].trim();
  return { mime_type: /^image\//.test(type) ? type : "image/jpeg", data: buf.toString("base64") };
}

/** Looks like the part of the OpenAI client the prompt steps use. Cast to OpenAI where one is expected.
 *  @param preferModel - put this model first in the fallback chain (e.g. "gemini-3.5-flash" for image analysis) */
export function getGeminiTextClient(preferModel?: string) {
  const key: string = process.env.GEMINI_API_KEY || "";
  if (!key) throw new Error("GEMINI_API_KEY is not set");
  const models = (process.env.GEMINI_TEXT_MODEL || "").split(",").map((m) => m.trim()).filter(Boolean);
  const base = models.length ? models : DEFAULT_MODELS;
  // If a preferred model is requested, put it first (deduplicated)
  const candidates = preferModel
    ? [preferModel, ...base.filter((m) => m !== preferModel)]
    : base;

  async function create(body: { messages: Msg[]; max_tokens?: number; temperature?: number }) {
    const contents = await Promise.all(
      body.messages.map(async (m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts:
          typeof m.content === "string"
            ? [{ text: m.content }]
            : await Promise.all(
                m.content.map(async (p) => (p.type === "text" ? { text: p.text } : { inline_data: await toInlineData(p.image_url.url) }))
              ),
      }))
    );

    // Gemini counts its internal "thinking" against the output limit, so a 60-token JSON answer can come back
    // empty. Turn thinking off (these are short, structured answers) and leave generous headroom.
    const call = (model: string, withThinking: boolean) =>
      fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          contents,
          generationConfig: {
            temperature: body.temperature ?? 0.7,
            maxOutputTokens: Math.max(body.max_tokens || 0, 2048),
            ...(withThinking ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
          },
        }),
        signal: AbortSignal.timeout((body.max_tokens || 0) > 4000 ? 180_000 : 60_000),
      });

    const order = workingModel ? [workingModel, ...candidates.filter((m) => m !== workingModel)] : candidates;
    let lastErr = "no Gemini model configured";
    for (const model of order) {
      let res: Response;
      try {
        res = await call(model, true);
        if (res.status === 400) res = await call(model, false); // a model that does not accept thinkingConfig
      } catch (e) {
        // timeout / network drop: try the next model instead of failing the whole step
        lastErr = `Gemini ${model} ${(e as Error).name}: ${(e as Error).message}`.slice(0, 200);
        console.error(`[GEMINI] ${lastErr}`);
        continue;
      }
      if ([403, 404, 429, 500, 502, 503, 504].includes(res.status)) {
        // retired / out of quota / overloaded (503): try the next model
        lastErr = `Gemini ${res.status} on ${model}: ${(await res.text().catch(() => "")).slice(0, 160)}`;
        console.error(`[GEMINI] ${lastErr}`);
        continue;
      }
      if (!res.ok) throw new Error(`Gemini ${res.status} on ${model}: ${(await res.text().catch(() => "")).slice(0, 200)}`);

      const json = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
      const text = (json.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
      if (!text) throw new Error(`Gemini ${model} returned no text (the answer may have been blocked)`);
      if (workingModel !== model) console.log(`[GEMINI] using model ${model}`);
      workingModel = model;
      return { model, choices: [{ message: { role: "assistant", content: text } }] };
    }
    throw new Error(lastErr);
  }

  return { chat: { completions: { create } } };
}
