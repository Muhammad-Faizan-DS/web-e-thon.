import { afterEach, describe, expect, it } from "vitest";
import { ApiError } from "../errors";
import { buildPrompt, DEFAULT_MODEL, generateInput, generateQuestions, GROQ_URL, pickOptions, rebalance, resetModelChoice, rightIsLongest, toQuestions } from "../question-generator";

const input = generateInput.parse({ topic: "Photosynthesis", level: "Grade 9", count: 3, difficulty: 2, marks: 2 });
const reply = (questions: unknown) => ({ questions });
const sequence = (values: number[]) => { let i = 0; return () => values[i++ % values.length]; };

async function code(promise: Promise<unknown>) {
  try { await promise; } catch (error) { return error instanceof ApiError ? [error.status, error.code] : error; }
  return "no error";
}

describe("AI question generator", () => {
  afterEach(() => { delete process.env.GROQ_API_KEY; delete process.env.GROQ_MODEL; resetModelChoice(); });

  it("turns the model's reply into single-answer questions with shuffled options", () => {
    const { valid, errors } = toQuestions(reply([
      { question: "Where does photosynthesis happen?", correct: "A. In chloroplasts", wrong: ["B) In mitochondria", "In ribosomes", "In the nucleus"] },
    ]), input, sequence([0, 0, 0]));
    expect(errors).toEqual([]);
    expect(valid).toHaveLength(1);
    const { question } = valid[0];
    expect(question).toMatchObject({ type: "single", topic: "Photosynthesis", difficulty: 2, marks: 2 });
    expect(question.options.map((option) => option.id)).toEqual(["a", "b", "c", "d"]);
    expect(question.options.filter((option) => option.isCorrect)).toEqual([expect.objectContaining({ text: "In chloroplasts" })]);
    // Labels the model added are stripped, and with random() = 0 the right answer no longer sits first.
    expect(question.options.map((option) => option.text)).not.toContain("B) In mitochondria");
    expect(question.options[0].isCorrect).toBe(false);
  });

  it("places the right answer wherever the shuffle puts it, not where the model wrote it", () => {
    const positions = new Set<number>();
    for (const r of [0, 0.3, 0.6, 0.99]) {
      const { valid } = toQuestions(reply([{ question: "Q?", correct: "Right", wrong: ["W1", "W2", "W3"] }]), input, () => r);
      positions.add(valid[0].question.options.findIndex((option) => option.isCorrect));
    }
    expect(positions.size).toBeGreaterThan(1);
  });

  it("skips questions without three different wrong answers, repeats and extras beyond the count", () => {
    const { valid, errors } = toQuestions(reply([
      { question: "Good one?", correct: "Yes", wrong: ["No", "Maybe", "Later"] },
      { question: "Too few?", correct: "Yes", wrong: ["No", "no", "Yes"] },
      { question: "good one?", correct: "Yes", wrong: ["No", "Maybe", "Later"] },
      { question: "Beyond the count?", correct: "Yes", wrong: ["No", "Maybe", "Later"] },
    ]), input);
    expect(valid.map((item) => item.row)).toEqual([1]);
    expect(errors.map((item) => item.row)).toEqual([2, 3]);
  });

  it("keeps where a question came from and labels it with the file name when there is no topic", () => {
    const { valid } = toQuestions(reply([{ question: "Q?", correct: "R", wrong: ["A", "B", "C"], source: "[Slide 4]" }]),
      { ...input, topic: "" }, Math.random, "Biology week 3");
    expect(valid[0]).toMatchObject({ source: "Slide 4", question: { topic: "Biology week 3" } });
  });

  it("rejects a reply that is not in the asked-for shape", () => {
    expect(() => toQuestions({ items: [] }, input)).toThrow(ApiError);
    expect(() => toQuestions(reply([]), input)).toThrow(ApiError);
  });

  it("sends only the examiner's own words and the balance rules", () => {
    const { system, user } = buildPrompt(generateInput.parse({ topic: "Fractions", notes: "Use pizza examples" }));
    expect(user).toContain("Topic: Fractions");
    expect(user).toContain("Teacher's notes: Use pizza examples");
    expect(user).toContain("Write 10 questions.");
    expect(user).not.toContain("Students:");
    expect(system).toContain("The correct answer must NOT be the longest");
    expect(() => generateInput.parse({ topic: "Fractions", extra: true })).toThrow();
    expect(() => generateInput.parse({ topic: "Fractions", count: 50 })).toThrow();
  });

  it("calls Groq with the key and maps its failures to plain errors", async () => {
    expect(await code(generateQuestions(input, async () => new Response("{}")))).toEqual([503, "GENERATOR_OFF"]);
    process.env.GROQ_API_KEY = ' "Bearer test-key"\n';
    process.env.GROQ_MODEL = "test-model";
    let sent: { url: string; init: RequestInit } | undefined;
    const ok = async (url: string | URL | Request, init?: RequestInit) => {
      sent = { url: String(url), init: init! };
      return Response.json({ choices: [{ message: { content: JSON.stringify(reply([{ question: "Q?", correct: "R", wrong: ["A", "B", "C"] }])) } }] });
    };
    const result = await generateQuestions(input, ok as typeof fetch);
    expect(result.valid).toHaveLength(1);
    expect(sent?.url).toBe(GROQ_URL);
    expect((sent?.init.headers as Record<string, string>).authorization).toBe("Bearer test-key");
    expect(JSON.parse(String(sent?.init.body))).toMatchObject({ model: "test-model", response_format: { type: "json_object" } });
    expect(JSON.parse(String(sent?.init.body))).not.toHaveProperty("reasoning_effort");

    expect(await code(generateQuestions(input, async () => new Response("slow down", { status: 429 })))).toEqual([429, "GENERATOR_BUSY"]);
    expect(await code(generateQuestions(input, async () => new Response("boom", { status: 500 })))).toEqual([502, "GENERATOR_FAILED"]);
    const groq = (status: number, error: object) => async () => Response.json({ error }, { status });
    expect(await code(generateQuestions(input, groq(401, { code: "invalid_api_key", message: "Invalid API Key" })))).toEqual([503, "GENERATOR_KEY_REFUSED"]);
    // A retired model with no other model to switch to.
    expect(await code(generateQuestions(input, groq(404, { code: "model_not_found", message: "The model does not exist" })))).toEqual([503, "GENERATOR_MODEL"]);
    expect(await code(generateQuestions(input, async () => Response.json({ choices: [{ message: { content: "not json" } }] })))).toEqual([502, "GENERATOR_FAILED"]);
    expect(await code(generateQuestions(input, async () => { throw new TypeError("offline"); }))).toEqual([502, "GENERATOR_FAILED"]);
  });

  it("retries once when the model writes broken JSON or the per-minute quota frees up within seconds", async () => {
    process.env.GROQ_API_KEY = "test-key";
    const good = () => Response.json({ choices: [{ message: { content: JSON.stringify(reply([{ question: "Q?", correct: "R", wrong: ["A", "B", "C"] }])) } }] });
    let calls = 0;
    const brokenOnce = (async () => ++calls === 1 ? Response.json({ error: { code: "json_validate_failed", message: "Failed to generate JSON" } }, { status: 400 }) : good()) as typeof fetch;
    expect((await generateQuestions(input, brokenOnce)).valid).toHaveLength(1);
    expect(calls).toBe(2);
    calls = 0;
    const busyOnce = (async () => ++calls === 1 ? Response.json({ error: { code: "rate_limit_exceeded", message: "Rate limit reached. Please try again in 0.05s." } }, { status: 429 }) : good()) as typeof fetch;
    expect((await generateQuestions(input, busyOnce)).valid).toHaveLength(1);
    expect(calls).toBe(2);
    calls = 0;
    const busyLong = (async () => { calls++; return Response.json({ error: { code: "rate_limit_exceeded", message: "Please try again in 42s." } }, { status: 429 }); }) as typeof fetch;
    expect(await code(generateQuestions(input, busyLong))).toEqual([429, "GENERATOR_BUSY"]);
    expect(calls).toBe(1);
  });

  it("switches to another available model when the chosen one was retired, and remembers it", async () => {
    process.env.GROQ_API_KEY = "test-key";
    const asked: string[] = [];
    const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith("/models")) return Response.json({ data: [{ id: "whisper-large-v3" }, { id: "openai/gpt-oss-20b", active: true }, { id: "some-new-llama-model" }] });
      const model = JSON.parse(String(init?.body)).model as string;
      asked.push(model);
      if (model === DEFAULT_MODEL) return Response.json({ error: { code: "model_not_found", message: "gone" } }, { status: 404 });
      return Response.json({ choices: [{ message: { content: JSON.stringify(reply([{ question: "Q?", correct: "R", wrong: ["A", "B", "C"] }])) } }] });
    }) as typeof fetch;
    expect((await generateQuestions(input, fetcher)).valid).toHaveLength(1);
    expect(await generateQuestions(input, fetcher)).toBeTruthy();
    expect(asked).toEqual([DEFAULT_MODEL, "openai/gpt-oss-20b", "openai/gpt-oss-20b"]);
  });

  describe("hiding the right answer: choosing wrong answers and rebalancing", () => {
    const content = (value: unknown) => Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] });
    const rightOf = (question: { options: Array<{ text: string; isCorrect: boolean }> }) => question.options.find((option) => option.isCorrect)!.text;
    const wrongOf = (question: { options: Array<{ text: string; isCorrect: boolean }> }) => question.options.filter((option) => !option.isCorrect).map((option) => option.text).sort();

    it("chooses, from five wrong answers, three that do not leave the right answer the longest", () => {
      const options = pickOptions("Which enzyme fixes carbon dioxide in the Calvin cycle?", "RuBisCO in the stroma",
        ["Lipase", "Amylase", "ATP synthase in the thylakoid membrane", "Pepsin", "Catalase in the peroxisome"]);
      expect(options.map((option) => option.id)).toEqual(["a", "b", "c", "d"]);
      expect(options.filter((option) => option.isCorrect).map((option) => option.text)).toEqual(["RuBisCO in the stroma"]);
      // The one wrong answer as detailed as the right one is kept; the far longer one would be easy to rule out.
      expect(wrongOf({ options })).toContain("Catalase in the peroxisome");
      expect(wrongOf({ options })).not.toContain("ATP synthase in the thylakoid membrane");
      expect(rightIsLongest({ type: "single", text: "", topic: "t", difficulty: 1, marks: 1, options })).toBe(false);
    });

    it("lets the right answer be longest by a hair, as it would be by chance", () => {
      const options = pickOptions("What drove the 1789 crisis?", "state bankruptcy and debt", ["a failed harvest in Provence", "royal army mutinies", "rising grain export duties", "new church tithes"]);
      expect(rightIsLongest({ type: "single", text: "", topic: "t", difficulty: 1, marks: 1, options })).toBe(false);
      const close = { type: "single" as const, text: "", topic: "t", difficulty: 1 as const, marks: 1, options: [
        { id: "a", text: "state bankruptcy and debt!", isCorrect: true }, { id: "b", text: "royal army mutinies", isCorrect: false },
        { id: "c", text: "rising grain export duty", isCorrect: false }, { id: "d", text: "new church tithes", isCorrect: false }] };
      expect(rightIsLongest(close)).toBe(false);
    });

    it("avoids wrong answers that are near-copies of each other", () => {
      const options = pickOptions("What happened to southern tax revenue after the capital moved?", "It fell as trade shifted north",
        ["Reduced tax revenue from southern provinces after the move", "Reduced tax revenue from southern provinces because of Delhi",
          "It rose with new port duties at Surat", "It stayed level under the old zamindars", "It doubled after the land survey"]);
      const wrong = wrongOf({ options });
      expect(wrong.filter((text) => text.startsWith("Reduced tax revenue")).length).toBeLessThanOrEqual(1);
    });

    it("uses the spare wrong answers in toQuestions, so no follow-up is needed", () => {
      const { valid, pools } = toQuestions(reply([{ question: "Which pigment absorbs light for photosynthesis?", correct: "Chlorophyll in the chloroplasts",
        wrong: ["Keratin", "Melanin", "Haemoglobin carried inside red blood cells", "Carotene", "Anthocyanin stored in vacuoles"] }]), input);
      expect(rightIsLongest(valid[0].question)).toBe(false);
      expect(pools.get(1)).toHaveLength(5);
    });

    const lopsided = () => toQuestions(reply([
      { question: "Which enzyme fixes carbon dioxide in the Calvin cycle?", correct: "RuBisCO, which attaches CO2 to ribulose bisphosphate", wrong: ["ATP synthase", "Amylase", "Lipase"] },
      { question: "Where does the Calvin cycle happen?", correct: "Stroma", wrong: ["Thylakoid membrane", "Nucleus", "Cell wall"] },
    ]), input);

    it("asks once for more wrong answers when every one is shorter, and keeps the right answer", async () => {
      const { valid: drafts, pools } = lopsided();
      expect(drafts.map(({ question }) => rightIsLongest(question))).toEqual([true, false]);
      let sent: { items: Array<{ id: number; correct: string; correctLength: number; wrongSoFar: string[] }> } | undefined;
      const fetcher = (async (_url: string | URL | Request, init?: RequestInit) => {
        sent = JSON.parse(JSON.parse(String(init?.body)).messages[1].content);
        return content({ fixes: [{ id: 1, wrong: ["ATP synthase, which attaches phosphate to ADP in the stroma", "Amylase, which breaks starch into glucose in the stroma",
          "Lipase, which splits stored fats into glycerol and fatty acids", "Pepsin"] }] });
      }) as typeof fetch;
      const result = await rebalance(drafts, pools, "key", fetcher);
      expect(sent?.items).toEqual([expect.objectContaining({ id: 1, correctLength: 52, wrongSoFar: ["ATP synthase", "Amylase", "Lipase"] })]);
      expect(result.rebalanced).toBe(1);
      const fixed = result.drafts[0].question;
      expect(rightIsLongest(fixed)).toBe(false);
      expect(rightOf(fixed)).toBe("RuBisCO, which attaches CO2 to ribulose bisphosphate");
      expect(result.drafts[1]).toBe(drafts[1]);
    });

    it("keeps the original when the new answers do not help, copy the answer, or the call fails", async () => {
      const { valid: drafts, pools } = lopsided();
      const tooShort = (async () => content({ fixes: [{ id: 1, wrong: ["Pepsin", "Catalase", "Lipase enzyme", "Trypsin"] }] })) as typeof fetch;
      expect(await rebalance(drafts, pools, "key", tooShort)).toMatchObject({ rebalanced: 0, drafts });
      const copies = (async () => content({ fixes: [{ id: 1, wrong: ["RuBisCO, which attaches CO2 to ribulose bisphosphate", "RuBisCO which attaches CO2 to ribulose bisphosphate!"] }] })) as typeof fetch;
      expect((await rebalance(drafts, pools, "key", copies)).rebalanced).toBe(0);
      const down = (async () => new Response("boom", { status: 500 })) as typeof fetch;
      expect(await rebalance(drafts, pools, "key", down)).toMatchObject({ rebalanced: 0, drafts });
    });

    it("makes no follow-up call when no question gives the answer away", async () => {
      let calls = 0;
      const fetcher = (async () => { calls++; return content({ fixes: [] }); }) as typeof fetch;
      const { valid, pools } = lopsided();
      const drafts = valid.slice(1);
      expect(await rebalance(drafts, pools, "key", fetcher)).toEqual({ drafts, rebalanced: 0 });
      expect(calls).toBe(0);
    });

    it("runs as part of generating", async () => {
      process.env.GROQ_API_KEY = "test-key";
      const replies = [
        { questions: [{ question: "Which pigment absorbs light?", correct: "Chlorophyll, the green pigment in chloroplasts", wrong: ["Keratin", "Melanin", "Haemoglobin"] }] },
        { fixes: [{ id: 1, wrong: ["Keratin, the tough protein found in hair and nails", "Melanin, the dark pigment found in human skin", "Haemoglobin, the red protein carried in blood cells"] }] },
      ];
      const fetcher = (async () => content(replies.shift())) as typeof fetch;
      const result = await generateQuestions(input, fetcher);
      expect(result.rebalanced).toBe(1);
      expect(rightIsLongest(result.valid[0].question)).toBe(false);
      expect(replies).toHaveLength(0);
    });
  });
});
