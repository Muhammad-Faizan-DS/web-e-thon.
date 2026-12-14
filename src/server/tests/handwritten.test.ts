import { afterEach, describe, expect, it } from "vitest";
import { checkTranscript, imageType, transcribePrompt } from "../handwritten";
import { vision, VISION_MODELS } from "../ai-provider";

const reply = (content: object) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }), { status: 200 });

describe("Handwritten sheets: pure parts", () => {
  afterEach(() => { delete process.env.GROQ_VISION_MODEL; });

  it("tells pictures by their bytes, not their names", () => {
    expect(imageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe("image/jpeg");
    expect(imageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]))).toBe("image/png");
    expect(imageType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(imageType(new TextEncoder().encode("%PDF-1.7 hello"))).toBeNull();
    expect(imageType(new TextEncoder().encode("<svg></svg>"))).toBeNull();
  });

  it("checks the AI's transcript", () => {
    expect(checkTranscript({ transcript: "  x = 3\r\nso y = 6 ", unclear: ["line 2 [?]", 4, " "], legible: true }))
      .toEqual({ transcript: "x = 3\nso y = 6", unclear: ["line 2 [?]"], legible: true });
    expect(checkTranscript({ transcript: "noise", legible: false })).toEqual({ transcript: "", unclear: [], legible: false });
    expect(checkTranscript("nonsense")).toEqual({ transcript: "", unclear: [], legible: false });
    expect(checkTranscript({ transcript: "a".repeat(9_000) }).transcript).toHaveLength(8_000);
    expect(transcribePrompt({ text: "Explain <b>", marks: 2 })).toContain("(2 marks): Explain ‹b>");
  });

  it("sends the photo as a data URL to a vision model, moving on when a model is retired", async () => {
    const calls: Array<{ model: string; content: unknown }> = [];
    const fetcher = (async (_url: string, init: RequestInit) => {
      const sent = JSON.parse(String(init.body)) as { model: string; messages: Array<{ content: unknown }> };
      calls.push({ model: sent.model, content: sent.messages[1].content });
      if (calls.length === 1) return new Response(JSON.stringify({ error: { code: "model_decommissioned", message: "gone" } }), { status: 400 });
      return reply({ transcript: "x = 3", unclear: [], legible: true });
    }) as unknown as typeof fetch;
    let used = "";
    const raw = await vision("key", "system", "read it", { mime: "image/png", bytes: Buffer.from([1, 2, 3]) }, fetcher, { onModel: (model) => { used = model; } });
    expect(raw).toEqual({ transcript: "x = 3", unclear: [], legible: true });
    expect(calls.map((call) => call.model)).toEqual(VISION_MODELS.slice(0, 2));
    expect(used).toBe(VISION_MODELS[1]);
    expect(calls[0].content).toEqual([{ type: "text", text: "read it" }, { type: "image_url", image_url: { url: "data:image/png;base64,AQID" } }]);
  });

  it("uses GROQ_VISION_MODEL first and reports a refused key plainly", async () => {
    process.env.GROQ_VISION_MODEL = "some/vision-model";
    const models: string[] = [];
    const fetcher = (async (_url: string, init: RequestInit) => {
      models.push((JSON.parse(String(init.body)) as { model: string }).model);
      return new Response(JSON.stringify({ error: { code: "invalid_api_key" } }), { status: 401 });
    }) as unknown as typeof fetch;
    await expect(vision("key", "s", "t", { mime: "image/jpeg", bytes: Buffer.from([1]) }, fetcher)).rejects.toMatchObject({ code: "GENERATOR_KEY_REFUSED" });
    expect(models).toEqual(["some/vision-model"]);
  });
});
