import { beforeAll, describe, expect, it } from "vitest";
import { settings } from "@/lib/contracts/core";
import { checkQuality, questionIssues, spreadTemplates, templateKey, type QualityQuestion } from "../question-quality";
import { drawPaper, paperSeed, type PaperQuestion } from "../paper";

beforeAll(() => { process.env.AUTH_SECRET ??= "unit-test-secret-for-paper-seeding-only"; });

let next = 0;
const q = (text: string, options: string[], right = 0, type = "single"): QualityQuestion => ({
  id: `q${next++}`, text, type, options: options.map((option, index) => ({ id: String.fromCharCode(97 + index), text: option, isCorrect: index === right })),
});

describe("question checker", () => {
  it("shows that 'pick the longest option' beats guessing on an AI-style bank, and flags each question", () => {
    const topics = ["supervised learning", "overfitting", "a confusion matrix", "cross-validation", "feature scaling", "regularisation", "precision", "recall"];
    const bank = topics.map((topic, i) => q(`Which statement about ${topic} is accurate?`, [
      `It is a technique that carefully balances several competing considerations to improve how the model generalises (${i})`,
      "It is slow", "It removes data", "It is optional"]));
    const report = checkQuality(bank);
    expect(report.guessScore).toBe(25);
    expect(report.strategies[0]).toMatchObject({ name: "Always pick the longest option", score: 100, questions: 8 });
    expect(report.flagged).toHaveLength(8);
    expect(report.flagged[0].issues[0]).toContain("clearly the longest");
  });

  it("stays quiet on a balanced bank", () => {
    const bank = [
      q("What does HTTP status 404 mean?", ["Not found", "Forbidden", "Server error", "Moved away"], 0),
      q("Which planet is largest?", ["Mars", "Jupiter", "Venus", "Earth"], 1),
      q("Which gas do plants absorb?", ["Oxygen", "Nitrogen", "Carbon dioxide", "Helium"], 2),
      q("Which sort is stable?", ["Heap sort", "Quick sort", "Selection sort", "Merge sort"], 3),
    ];
    const report = checkQuality(bank);
    expect(report.flagged).toEqual([]);
    expect(report.lookAlikes).toEqual([]);
    const longest = report.strategies.find(({ name }) => name.includes("longest"));
    expect(longest!.score).toBeLessThanOrEqual(report.guessScore + 25);
  });

  it("names each giveaway on its own question", () => {
    expect(questionIssues(q("Why does a neural network need an activation function?",
      ["Activation function adds non-linearity to the network", "It speeds up training", "It stores the data", "It lowers memory use"])))
      .toContain("Only the right answer repeats words from the question (activation, function, network).");
    expect(questionIssues(q("Which is true of backups?", ["They should be tested", "They never fail", "They always restore everything", "They must be on tape"])))
      .toContain("Only the wrong options use absolute words such as always or never.");
    expect(questionIssues(q("Which are prime?", ["2", "3", "5", "All of the above"], 3)))
      .toContain("\"All of the above\" (or similar) is the right answer. Students learn to pick it.");
    expect(questionIssues(q("Pick the safe option", ["Use HTTPS.", "Use HTTP", "Use FTP", "Use Telnet"])))
      .toContain("Only the right answer ends with a full stop.");
    expect(questionIssues(q("A fruit that grows on trees is an", ["apple", "banana", "grape", "melon"])))
      .toContain("Only the right answer fits \"an\" at the end of the question.");
    expect(questionIssues(q("Pick one", ["Red apple", "red apple", "Green pear", "Blue plum"], 2))[0]).toBe("Options 1 and 2 are almost the same.");
    expect(questionIssues(q("Explain recursion", [], 0, "written"))).toEqual([]);
  });

  it("groups the same question with new numbers, and finds demo names reused across the bank", () => {
    expect(templateKey("What is 23 + 1?")).toBe(templateKey("What is 40 + 7?"));
    const names = ["Ali", "Ali", "Ali", "Ali", "Sara"];
    const bank = [q("What is 23 + 1?", ["24", "25", "22", "21"]), q("What is 40 + 7?", ["47", "46", "48", "45"]),
      ...names.map((name, i) => q(`A shop owned by ${name} sells ${i + 2} pens. How many pens are left after one sale?`, ["1", "2", "3", "4"]))];
    const report = checkQuality(bank);
    expect(report.lookAlikes[0].questionIds).toHaveLength(5);
    expect(report.lookAlikes[1].questionIds).toEqual([bank[0].id, bank[1].id]);
    expect(report.reused).toEqual([{ word: "Ali", questions: 4 }]);
  });

  it("draws different templates before repeats, so a paper does not get the same question twice with new numbers", () => {
    expect(spreadTemplates([{ text: "1 + 1" }, { text: "2 + 2" }, { text: "Name a prime" }]).map(({ text }) => text))
      .toEqual(["1 + 1", "Name a prime", "2 + 2"]);
    const pool: PaperQuestion[] = ["What is 1 + 2?", "What is 3 + 4?", "What is 5 + 6?", "Name the capital of France", "Name a prime number"]
      .map((text, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, type: "single", topic: "Mixed", difficulty: 1, marks: 1, text,
        options: ["a", "b"].map((id) => ({ id, text: id, isCorrect: id === "a" })) }));
    const config = settings.parse({ blueprint: [{ topic: "Mixed", difficulty: 1, count: 3 }] });
    for (const key of ["K1", "K2", "K3", "K4", "K5", "K6"]) {
      const drawn = drawPaper(pool, config, { seed: paperSeed(key) }).map(({ text }) => templateKey(text));
      expect(new Set(drawn).size).toBe(3);
    }
  });
});
