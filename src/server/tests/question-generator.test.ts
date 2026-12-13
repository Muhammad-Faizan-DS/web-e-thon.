import { afterEach, describe, expect, it } from "vitest";
import { ApiError } from "../errors";
import { buildPrompt, DEFAULT_MODEL, generateInput, generateQuestions, GROQ_URL, rebalance, resetModelChoice, rightIsLongest, toQuestions } from "../question-generator";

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

  describe("rebalancing answers so the longest option is not a giveaway", () => {
    const content = (value: unknown) => Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] });
    const lopsided = () => toQuestions(reply([
      { question: "Which enzyme fixes carbon dioxide in the Calvin cycle?", correct: "RuBisCO, which attaches CO2 to ribulose bisphosphate", wrong: ["ATP synthase", "Amylase", "Lipase"] },
      { question: "Where does the Calvin cycle happen?", correct: "Stroma", wrong: ["Thylakoid membrane", "Nucleus", "Cell wall"] },
    ]), input).valid;

    it("rewrites only the wrong answers of lopsided questions and keeps the right answer", async () => {
      const drafts = lopsided();
      expect(drafts.map(({ question }) => rightIsLongest(question))).toEqual([true, false]);
      let sent: { items: Array<{ id: number; correct: string; writeWrongAnswersWithCharacters: number[] }> } | undefined;
      const fetcher = (async (_url: string | URL | Request, init?: RequestInit) => {
        sent = JSON.parse(JSON.parse(String(init?.body)).messages[1].content);
        return content({ fixes: [{ id: 1, wrong: ["ATP synthase, which attaches phosphate to ADP in the stroma", "Amylase, which breaks starch into glucose in the stroma", "Lipase, which splits fats into glycerol"] }] });
      }) as typeof fetch;
      const result = await rebalance(drafts, "key", fetcher);
      expect(sent?.items.map((item) => item.id)).toEqual([1]);
      expect(sent?.items[0].writeWrongAnswersWithCharacters).toEqual([64, 58, 48]);
      expect(result.rebalanced).toBe(1);
      const fixed = result.drafts[0].question;
      expect(rightIsLongest(fixed)).toBe(false);
      expect(fixed.options.filter((option) => option.isCorrect)).toEqual([expect.objectContaining({ text: "RuBisCO, which attaches CO2 to ribulose bisphosphate" })]);
      expect(fixed.options.map((option) => option.id)).toEqual(["a", "b", "c", "d"]);
      expect(result.drafts[1]).toBe(drafts[1]);
    });

    it("tries a second round, saying how short the first fell, and keeps the original if both fail", async () => {
      const drafts = lopsided();
      const asked: Array<{ previousAttemptWasTooShort?: number[] }> = [];
      const fetcher = (async (_url: string | URL | Request, init?: RequestInit) => {
        asked.push(JSON.parse(JSON.parse(String(init?.body)).messages[1].content).items[0]);
        return asked.length === 1
          ? content({ fixes: [{ id: 1, wrong: ["ATP synthase", "Amylase", "Lipase enzyme"] }] })
          : content({ fixes: [{ id: 1, wrong: ["ATP synthase, which attaches phosphate to ADP in the stroma", "Amylase, which breaks starch into glucose in the stroma", "Lipase, which splits fats"] }] });
      }) as typeof fetch;
      const result = await rebalance(drafts, "key", fetcher);
      expect(asked).toHaveLength(2);
      expect(asked[1].previousAttemptWasTooShort).toEqual([12, 7, 13]);
      expect(result.rebalanced).toBe(1);
    });

    it("keeps the original when the rewrite still gives the answer away, repeats it, or the call fails", async () => {
      const drafts = lopsided();
      const tooShort = (async () => content({ fixes: [{ id: 1, wrong: ["ATP synthase", "Amylase", "Lipase enzyme"] }] })) as typeof fetch;
      expect(await rebalance(drafts, "key", tooShort)).toMatchObject({ rebalanced: 0, drafts });
      const copiesAnswer = (async () => content({ fixes: [{ id: 1, wrong: ["RuBisCO, which attaches CO2 to ribulose bisphosphate", "A much longer wrong answer about something else entirely", "Another long wrong answer that is not right at all"] }] })) as typeof fetch;
      expect((await rebalance(drafts, "key", copiesAnswer)).rebalanced).toBe(0);
      const down = (async () => new Response("boom", { status: 500 })) as typeof fetch;
      expect(await rebalance(drafts, "key", down)).toMatchObject({ rebalanced: 0, drafts });
    });

    it("makes no second call when no question is lopsided", async () => {
      let calls = 0;
      const fetcher = (async () => { calls++; return content({ fixes: [] }); }) as typeof fetch;
      const drafts = lopsided().slice(1);
      expect(await rebalance(drafts, "key", fetcher)).toEqual({ drafts, rebalanced: 0 });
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
