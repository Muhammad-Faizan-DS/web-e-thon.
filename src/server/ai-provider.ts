import { fail } from "./errors";

/**
 * The one free AI provider (Groq's OpenAI-compatible API), shared by the question generator (PRD §24.7) and the grading
 * copilot (PRD §24.9). Optional: without GROQ_API_KEY every AI feature is off. Replies are parsed as JSON and treated as
 * untrusted by the callers. The key never leaves the server and is never logged.
 */
export const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
export const DEFAULT_MODEL = "openai/gpt-oss-120b";
/** The key as pasted, without the quotes, "Bearer " prefix or spaces a copy can bring along. */
export const groqKey = () => (process.env.GROQ_API_KEY ?? "").trim().replace(/^["']|["']$/g, "").replace(/^Bearer\s+/i, "").trim();

export type ChatOptions = { temperature?: number; maxTokens?: number; tooLong?: string; onModel?: (model: string) => void };

/**
 * Groq retires models (llama-3.3-70b-versatile went in Aug 2026). When the chosen one is gone, the first available model
 * from this list is used instead, then any other chat model the key can use. The pick is kept until the server restarts.
 */
export const PREFERRED_MODELS = [DEFAULT_MODEL, "openai/gpt-oss-20b", "qwen/qwen3.8-27b", "qwen/qwen3.6-27b", "meta-llama/llama-4-maverick-17b-128e-instruct",
  "meta-llama/llama-4-scout-17b-16e-instruct", "qwen/qwen3-32b", "llama-3.1-8b-instant"];
const NOT_CHAT = /whisper|tts|guard|orpheus|playai|compound|embed|safeguard|prompt-guard|distil/i;
let fallbackModel: string | undefined;
export const resetModelChoice = () => { fallbackModel = undefined; };

async function availableModel(key: string, fetcher: typeof fetch, refused: string) {
  try {
    const response = await fetcher(GROQ_URL.replace("/chat/completions", "/models"), { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return undefined;
    const ids = ((await response.json()) as { data?: Array<{ id?: string; active?: boolean }> }).data
      ?.filter((model) => model.id && model.active !== false && model.id !== refused && !NOT_CHAT.test(model.id)).map((model) => model.id!) ?? [];
    return PREFERRED_MODELS.find((id) => ids.includes(id)) ?? ids.find((id) => /gpt-oss|qwen|llama|kimi|deepseek|gemma|mistral/i.test(id));
  } catch { return undefined; }
}

type GroqError = { status: number; code?: string; message?: string };

type Content = string | Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }>;

async function callGroq(key: string, model: string, system: string, user: Content, fetcher: typeof fetch, options: ChatOptions) {
  let response: Response;
  try {
    response = await fetcher(GROQ_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
        response_format: { type: "json_object" },
        temperature: options.temperature ?? 0.7,
        max_tokens: options.maxTokens ?? 6_000,
        // gpt-oss models think before answering; a short think leaves room for the questions.
        ...model.startsWith("openai/gpt-oss") && { reasoning_effort: "low" },
      }),
      signal: AbortSignal.timeout(50_000),
    });
  } catch {
    return fail(502, "GENERATOR_FAILED", "Could not reach the AI service. Try again in a moment.");
  }
  if (response.ok) return { response };
  const reason = await response.json().then((value: { error?: { code?: string; message?: string } }) => value?.error, () => undefined);
  // Groq's own reason goes to the server log (never the key); the examiner gets a message they can act on.
  console.error("Groq request failed", { status: response.status, code: reason?.code, message: reason?.message?.slice(0, 300), model });
  return { error: { status: response.status, code: reason?.code, message: reason?.message } satisfies GroqError };
}

const modelGone = (error: GroqError) => error.status === 404 || /model_(not_found|decommissioned)/.test(error.code ?? "")
  || /model.*(not exist|decommission|retired|not found)/i.test(error.message ?? "");

/** One chat request with the model fallback; returns the parsed JSON reply. Errors become plain messages. */
export async function chat(key: string, system: string, user: string, fetcher: typeof fetch, options: ChatOptions = {}): Promise<unknown> {
  let model = fallbackModel ?? (process.env.GROQ_MODEL?.trim() || DEFAULT_MODEL);
  let result = await callGroq(key, model, system, user, fetcher, options);
  // Two hiccups worth one quiet retry: the model now and then writes broken JSON, and the free tier's per-minute token
  // limit usually frees up within seconds (Groq says how many).
  if (result.error?.code === "json_validate_failed") result = await callGroq(key, model, system, user, fetcher, options);
  const wait = result.error?.status === 429 ? Number(result.error.message?.match(/try again in ([\d.]+)s/i)?.[1]) : NaN;
  if (wait > 0 && wait <= 8) {
    await new Promise((resolve) => setTimeout(resolve, Math.ceil(wait * 1000) + 250));
    result = await callGroq(key, model, system, user, fetcher, options);
  }
  if (result.error && modelGone(result.error)) {
    const other = await availableModel(key, fetcher, model);
    if (other) {
      console.warn(`Groq model ${model} is unavailable; using ${other}. Set GROQ_MODEL to choose one.`);
      fallbackModel = model = other;
      result = await callGroq(key, model, system, user, fetcher, options);
    }
  }
  if (result.error) raise(result.error, options);
  options.onModel?.(model);
  return parseReply(result.response!);
}

/** The examiner-facing message for a Groq error. */
function raise(error: GroqError, options: ChatOptions): never {
  if (error.status === 429) fail(429, "GENERATOR_BUSY", "The free AI quota is busy. Wait a minute and try again.");
  if (error.status === 401 || error.code === "invalid_api_key") {
    fail(503, "GENERATOR_KEY_REFUSED", "The AI service refused this server's key. Ask the admin to check GROQ_API_KEY.");
  }
  if (error.status === 403) fail(503, "GENERATOR_BLOCKED", "The AI service blocked this request. Ask the admin to check the Groq account and its limits.");
  if (modelGone(error)) fail(503, "GENERATOR_MODEL", "The AI model is not available. Ask the admin to check GROQ_MODEL.");
  if (error.status === 413 || /too large|context|tokens per minute/i.test(error.message ?? "")) {
    fail(413, "GENERATOR_TOO_LONG", options.tooLong ?? "That was too much text for the free AI quota. Ask for fewer questions or upload a shorter part.");
  }
  fail(502, "GENERATOR_FAILED", "The AI service could not answer. Try again in a moment.");
}

async function parseReply(response: Response): Promise<unknown> {
  const body = await response.json().catch(() => null) as { choices?: Array<{ message?: { content?: string } }> } | null;
  try { return JSON.parse(body?.choices?.[0]?.message?.content ?? ""); } catch {
    return fail(502, "GENERATOR_FAILED", "The AI reply was not in the expected format. Try again.");
  }
}

/** Groq's free models that read images, best first. GROQ_VISION_MODEL picks another. */
export const VISION_MODELS = ["meta-llama/llama-4-scout-17b-16e-instruct", "meta-llama/llama-4-maverick-17b-128e-instruct"];

/** One request with a picture (a photo of a handwritten answer); returns the parsed JSON reply. */
export async function vision(key: string, system: string, text: string, image: { mime: string; bytes: Buffer }, fetcher: typeof fetch,
  options: ChatOptions = {}): Promise<unknown> {
  const content: Content = [{ type: "text", text }, { type: "image_url", image_url: { url: `data:${image.mime};base64,${image.bytes.toString("base64")}` } }];
  const models = [...new Set([process.env.GROQ_VISION_MODEL?.trim(), ...VISION_MODELS].filter((model): model is string => Boolean(model)))];
  for (const [index, model] of models.entries()) {
    const result = await callGroq(key, model, system, content, fetcher, options);
    if (!result.error) {
      options.onModel?.(model);
      return parseReply(result.response);
    }
    if (!modelGone(result.error) || index === models.length - 1) raise(result.error, options);
  }
  return fail(503, "GENERATOR_MODEL", "No AI model that reads images is available. Ask the admin to set GROQ_VISION_MODEL.");
}
