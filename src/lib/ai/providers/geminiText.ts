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
// Env: GEMINI_API_KEY (free key from Google AI Studio), GEMINI_TEXT_MODEL (default gemini-2.5-flash).
// ============================================================

type Part = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
type Msg = { role: string; content: string | Part[] };

const DEFAULT_MODEL = "gemini-2.5-flash";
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

/** Looks like the part of the OpenAI client the prompt steps use. Cast to OpenAI where one is expected. */
export function getGeminiTextClient() {
  const key: string = process.env.GEMINI_API_KEY || "";
  if (!key) throw new Error("GEMINI_API_KEY is not set");
  const model = process.env.GEMINI_TEXT_MODEL || DEFAULT_MODEL;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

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

    // Gemini 2.5 counts its internal "thinking" against the output limit, so a 60-token JSON answer can come back
    // empty. Turn thinking off (these are short, structured answers) and leave generous headroom.
    const call = (withThinking: boolean) =>
      fetch(endpoint, {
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
        signal: AbortSignal.timeout(60_000),
      });

    let res = await call(true);
    if (res.status === 400) res = await call(false); // a model that does not accept thinkingConfig
    if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);

    const json = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    const text = (json.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
    if (!text) throw new Error("Gemini returned no text (the answer may have been blocked)");
    return { model, choices: [{ message: { role: "assistant", content: text } }] };
  }

  return { chat: { completions: { create } } };
}
