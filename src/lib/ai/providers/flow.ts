// ============================================================
// UXLLY — Nano Banana image provider (through the flow-worker)
// Sends the prompt + reference images to the flow-worker service, which makes the
// image in Google Flow with one of the pooled accounts and returns an image URL.
// Selected with imageProvider "nanobanana" (composer dropdown) or IMAGE_PROVIDER=nanobanana.
// ============================================================

import { brandRulesText } from "@/lib/billing/usage";
import type { ImageGenerationRequest, ImageGenerationResponse } from "@/types";
import type { StyleGuideData } from "@/types";
import { prepareForFlow, compactFlowPrompt } from "@/lib/ai/providers/openai";
import { prepareForFlowClone, cloneFlowEnabled } from "@/lib/ai/cloneFlow";
import { persistDataImage } from "@/lib/storage";

/** Thrown instead of submitting when FLOW_MANUAL=1: carries everything needed to run the job by hand in Flow. */
export class FlowManualHandoff extends Error {
  constructor(public prompt: string, public attachments: string[], public reference: string | null, public trace: string = "", public original: string = "", public beforeCompact: string = "") {
    super("Flow manual mode: nothing was submitted");
  }
}

export function flowConfigured(): boolean {
  return !!(process.env.FLOW_WORKER_URL && process.env.FLOW_WORKER_TOKEN);
}

export async function flowGenerateImage(
  request: ImageGenerationRequest & {
    referenceImages?: string[];
    productImage?: string | null;
    attachments?: string[];          // more attached images (product shots etc.), if the caller has them
    styleGuide?: Partial<StyleGuideData> | null;
    platform?: string;
    brandName?: string | null;
  }
): Promise<ImageGenerationResponse> {
  const base = process.env.FLOW_WORKER_URL;
  const token = process.env.FLOW_WORKER_TOKEN;
  if (!base || !token) throw new Error("Nano Banana is not configured (FLOW_WORKER_URL / FLOW_WORKER_TOKEN)");

  const prepArgs = {
    prompt: request.prompt,
    size: request.size,
    referenceImages: request.referenceImages,
    styleGuide: request.styleGuide,
    platform: request.platform,
    brandName: request.brandName,
    productImage: request.productImage,
  };
  // PRIMARY: the clone flow — Gemini studies the reference's style/psychology, writes the prompt,
  // and the reference goes to Flow in FULL COLOUR. BACKUP: prepareForFlow (the previous path, which
  // builds the brand wrapper and sends ONE colour-stripped style reference). CLONE_FLOW=0 forces backup.
  let prepared: { prompt: string; reference: string | null; structured: boolean; trace: string };
  if (cloneFlowEnabled() && request.referenceImages && request.referenceImages.length > 0) {
    try {
      prepared = await prepareForFlowClone(prepArgs);
      console.log("[FLOW] prompt built by: CLONE FLOW (primary)");
    } catch (e) {
      console.error("[FLOW] clone flow failed, falling back to prepareForFlow:", e);
      prepared = await prepareForFlow(prepArgs);
    }
  } else {
    prepared = await prepareForFlow(prepArgs);
  }

  // Attachments (the product photo and any others) are a different thing from the single style reference.
  const maxAttachments = Math.max(1, Number(process.env.FLOW_MAX_ATTACHMENTS || 3));
  const attachments = [request.productImage, ...(request.attachments || [])]
    .filter((r): r is string => !!r)
    .slice(0, maxAttachments);
  // Send CDN links, not base64: upload each image to R2 and pass the public URL (the worker downloads it).
  // Falls back to the data URL if R2 isn't configured or the upload fails.
  const toCdn = (img: string | null) => (img ? persistDataImage(img, "flow-refs") : Promise.resolve(null));
  const attachmentUrls = await Promise.all(attachments.map((a) => toCdn(a) as Promise<string>));
  const reference = await toCdn(prepared.reference);
  const rules = brandRulesText();
  const beforeCompact = rules ? `${prepared.prompt}\n\n${rules}` : prepared.prompt;
  const prompt = await compactFlowPrompt(beforeCompact);
  console.log("[FLOW] original request prompt:", String(request.prompt).slice(0, 4000));
  console.log("[FLOW] FINAL prompt sent to Flow (" + prompt.length + " chars):", prompt);
  console.log("[FLOW] prompt:", prepared.structured ? "structured (same as OpenAI)" : "standard brand prompt",
    "| attachments:", attachments.length, "| reference:", reference && process.env.FLOW_USE_REFERENCE !== "0" ? "yes" : "no (FLOW_USE_REFERENCE=0)");

  if (process.env.FLOW_MANUAL === "1") throw new FlowManualHandoff(prompt, attachmentUrls, reference, prepared.trace, String(request.prompt), beforeCompact);

  // Submit the job, then poll it. One long request would be cut off by Node's 5-minute header timeout,
  // and a Nano Banana ad can take longer than that.
  const root = base.replace(/\/$/, "");
  const auth = { Authorization: `Bearer ${token}` };
  const errDetail = async (res: Response) => {
    try {
      const j = await res.json();
      return typeof j?.detail === "string" ? j.detail : j?.detail?.error || JSON.stringify(j).slice(0, 200);
    } catch {
      return (await res.text().catch(() => "")).slice(0, 200);
    }
  };

  const submit = await fetch(`${root}/jobs`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...auth },
    // FLOW_USE_REFERENCE=0: do not upload the template image into Flow. The prompt still carries the template's
    // style (visual DNA); this just skips the upload that the worker's download step trips over.
    body: JSON.stringify({ prompt, size: request.size, attachments: attachmentUrls, reference: process.env.FLOW_USE_REFERENCE === "0" ? null : reference }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!submit.ok) throw new Error(`Nano Banana worker error: ${submit.status} — ${await errDetail(submit)}`);
  const job = await submit.json();
  if (!job?.id) throw new Error("Nano Banana worker did not return a job id");

  const deadline = Date.now() + Number(process.env.FLOW_WORKER_TIMEOUT_MS || 600_000);
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 3000));
    const st = await fetch(`${root}/jobs/${job.id}`, { headers: auth, signal: AbortSignal.timeout(30_000) }).catch(() => null);
    if (!st || !st.ok) continue; // a brief network blip: keep polling
    const data = await st.json();
    if (data.status === "done" && data.url) return { url: data.url, revisedPrompt: request.prompt, flowDebug: { prompt, attachments: attachmentUrls, reference, trace: prepared.trace, original: String(request.prompt), beforeCompact } };
    if (data.status === "failed") {
      // "failed_after_3_attempts" alone says nothing. Log the whole job and add any real reason the worker sent.
      console.error("[FLOW] worker job failed:", JSON.stringify(data).slice(0, 1500));
      const parts: string[] = [];
      const add = (v: unknown) => { if (typeof v === "string" && v.trim() && !parts.includes(v.trim())) parts.push(v.trim()); };
      add(data.error); add(data.last_error); add(data.reason); add(data.detail);
      const list = Array.isArray(data.attempts) ? data.attempts : Array.isArray(data.errors) ? data.errors : [];
      const last = list[list.length - 1];
      add(typeof last === "string" ? last : last?.error);
      throw new Error(`Nano Banana worker error: failed — ${parts.join(" — ").slice(0, 400) || "unknown"}`);
    }
  }
  throw new Error("Nano Banana worker error: timed out waiting for the image");
}
