import { describe, expect, it } from "vitest";
import { previewQuestions } from "../imports";
import { ApiError } from "../errors";

// Question bank import preview (PRD §8): parses and validates only, never writes.
const preview = (format: Parameters<typeof previewQuestions>[0]["format"], content: string) => previewQuestions({ format, content });

function rejects(run: () => unknown, code: string) {
  try { run(); } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe(code);
    expect((error as ApiError).status).toBe(400);
    return;
  }
  throw new Error(`expected ${code}`);
}

const correct = (row: { question: { options: Array<{ id: string; isCorrect: boolean }> } }) =>
  row.question.options.filter(({ isCorrect }) => isCorrect).map(({ id }) => id);

describe("CSV questions", () => {
  it("reads the answer as a letter, a number or the choice text", () => {
    const { valid, errors } = preview("csv", [
      "question,optionA,optionB,optionC,answer,topic,difficulty,marks",
      "2 + 2,3,4,5,B,Arithmetic,1,2",
      "3 + 3,6,7,8,1,Arithmetic,2,1",
      "Capital of France,Berlin,Paris,Rome,paris,Geography,3,1",
    ].join("\n"));
    expect(errors).toEqual([]);
    expect(valid.map(({ row }) => row)).toEqual([1, 2, 3]);
    expect(valid.map(correct)).toEqual([["B"], ["A"], ["B"]]);
    expect(valid[0].question).toMatchObject({ type: "single", text: "2 + 2", topic: "Arithmetic", difficulty: 1, marks: 2 });
    expect(valid[2].question).toMatchObject({ topic: "Geography", difficulty: 3 });
  });

  it("marks several answers as multi-select and keeps quoted commas in text", () => {
    const { valid, errors } = preview("csv", [
      "Question Text,Option 1,Option 2,Option 3,Correct Answer",
      "\"Pick the primes, all of them\",2,3,4,\"A, B\"",
    ].join("\n"));
    expect(errors).toEqual([]);
    expect(valid[0].question).toMatchObject({ type: "multi", text: "Pick the primes, all of them", topic: "General", difficulty: 2, marks: 1 });
    expect(correct(valid[0])).toEqual(["A", "B"]);
  });

  it("maps type aliases and accepts written questions without choices", () => {
    const { valid, errors } = preview("csv", [
      "type,question,optionA,optionB,answer",
      "Essay,Explain recursion,,,",
      "short answer,Define a stack,,,",
      "MCQ,Is 7 prime?,Yes,No,A",
    ].join("\n"));
    expect(errors).toEqual([]);
    expect(valid.map(({ question }) => question.type)).toEqual(["written", "written", "single"]);
    expect(valid[0].question.options).toEqual([]);
  });

  it("accepts an options column holding JSON", () => {
    const options = JSON.stringify([{ id: "x", text: "Yes", isCorrect: true }, { id: "y", text: "No", isCorrect: false }]);
    const { valid, errors } = preview("csv", `type,question,options\nsingle,Is 2 even?,"${options.replace(/"/g, "\"\"")}"`);
    expect(errors).toEqual([]);
    expect(correct(valid[0])).toEqual(["x"]);
  });

  it("reports bad rows by their 1-based number and keeps the good ones", () => {
    const { valid, errors } = preview("csv", [
      "question,optionA,optionB,answer,marks",
      "Fine,Yes,No,A,1",
      "Answer not listed,Yes,No,D,1",
      "Too many marks,Yes,No,A,5000",
      ",Yes,No,A,1",
    ].join("\n"));
    expect(valid.map(({ row }) => row)).toEqual([1]);
    expect(errors.map(({ row }) => row)).toEqual([2, 3, 4]);
    expect(errors[0].message).toBe("The answer must match one of the listed choices.");
    expect(errors[1].message).toContain("marks");
    expect(errors[2].message).toContain("text");
  });

  it("rejects a choice question with no answer", () => {
    const { valid, errors } = preview("csv", "question,optionA,optionB,answer\nNo key,Yes,No,");
    expect(valid).toEqual([]);
    expect(errors).toHaveLength(1);
  });
});

describe("pasted text questions", () => {
  it("splits numbered questions and reads choices and meta lines", () => {
    const { valid, errors } = preview("text", [
      "1. What is 2 + 2?",
      "A) 3",
      "B) 4",
      "Answer: B",
      "Topic: Arithmetic",
      "Difficulty: easy",
      "Marks: 2",
      "",
      "2. Which are even?",
      "A. 2",
      "B. 3",
      "C. 4",
      "Correct answers: A, C",
      "Difficulty: hard",
      "Points: 3",
      "Q3: Describe a queue.",
    ].join("\n"));
    expect(errors).toEqual([]);
    expect(valid).toHaveLength(3);
    expect(valid[0].question).toMatchObject({ type: "single", text: "What is 2 + 2?", topic: "Arithmetic", difficulty: 1, marks: 2 });
    expect(correct(valid[0])).toEqual(["B"]);
    expect(valid[1].question).toMatchObject({ type: "multi", difficulty: 3, marks: 3 });
    expect(correct(valid[1])).toEqual(["A", "C"]);
    expect(valid[2].question).toMatchObject({ type: "written", text: "Describe a queue.", options: [] });
  });

  it("splits unnumbered questions on blank lines and flags an unknown answer", () => {
    const { valid, errors } = preview("text", "Is the sky blue?\nA) Yes\nB) No\nAnswer: A\n\nIs grass red?\nA) Yes\nB) No\nAnswer: E");
    expect(valid.map(({ row }) => row)).toEqual([1]);
    expect(errors).toEqual([{ row: 2, message: "The answer must match one of the listed choices." }]);
  });
});

describe("GIFT questions", () => {
  it("reads categories, single and weighted multi answers, essays and comments", () => {
    const { valid, errors } = preview("gift", [
      "// a comment line is ignored",
      "$CATEGORY: Networking",
      "",
      "::Q1:: Which layer routes packets? {=Network ~Transport ~Session}",
      "",
      "Which are protocols? {~%50%TCP ~%50%UDP ~%-100%HTML}",
      "",
      "Explain TCP handshakes. {}",
    ].join("\n"));
    expect(errors).toEqual([]);
    expect(valid.map(({ question }) => [question.type, question.topic])).toEqual([
      ["single", "Networking"], ["multi", "Networking"], ["written", "Networking"]]);
    expect(valid[0].question.text).toBe("Which layer routes packets?");
    expect(valid[0].question.options.map(({ text }) => text)).toEqual(["Network", "Transport", "Session"]);
    expect(correct(valid[0])).toEqual(["1"]);
    expect(correct(valid[1])).toEqual(["1", "2"]);
  });

  it("drops answer feedback after # from the choice text", () => {
    const { valid } = preview("gift", "2 + 2? {=4#well done ~5#no}");
    expect(valid[0].question.options.map(({ text }) => text)).toEqual(["4", "5"]);
  });

  it("reports a block without answers as an error rather than guessing", () => {
    const { valid, errors } = preview("gift", "Just a sentence with no braces");
    expect(valid).toEqual([]);
    expect(errors.map(({ row }) => row)).toEqual([1]);
  });
});

describe("Moodle XML questions", () => {
  const quiz = (body: string) => `<?xml version="1.0" encoding="UTF-8"?><quiz>${body}</quiz>`;

  it("reads the category, single and multi choice, essays and grades", () => {
    const { valid, errors } = preview("moodle-xml", quiz(`
      <question type="category"><category><text>$course$/Top/Databases</text></category></question>
      <question type="multichoice">
        <questiontext format="html"><text><![CDATA[<p>Which is a <b>key</b>?</p>]]></text></questiontext>
        <defaultgrade>2</defaultgrade><single>true</single>
        <answer fraction="100"><text>Primary</text></answer>
        <answer fraction="0"><text>Banana</text></answer>
      </question>
      <question type="multichoice">
        <questiontext><text>Pick the SQL verbs</text></questiontext>
        <single>false</single>
        <answer fraction="50"><text>SELECT</text></answer>
        <answer fraction="50"><text>INSERT</text></answer>
        <answer fraction="-100"><text>JUMP</text></answer>
      </question>
      <question type="essay"><questiontext><text>Explain normal forms.</text></questiontext></question>`));
    expect(errors).toEqual([]);
    expect(valid.map(({ question }) => [question.type, question.topic, question.marks])).toEqual([
      ["single", "Databases", 2], ["multi", "Databases", 1], ["written", "Databases", 1]]);
    expect(valid[0].question.text).toBe("Which is a key?");
    expect(correct(valid[0])).toEqual(["1"]);
    expect(correct(valid[1])).toEqual(["1", "2"]);
  });

  it("reports question types it cannot grade instead of importing them", () => {
    const { valid, errors } = preview("moodle-xml", quiz(`<question type="matching"><questiontext><text>Match</text></questiontext></question>`));
    expect(valid).toEqual([]);
    expect(errors.map(({ row }) => row)).toEqual([1]);
  });

  it("refuses document types, entities and broken XML", () => {
    rejects(() => preview("moodle-xml", `<?xml version="1.0"?><!DOCTYPE quiz [<!ENTITY x "boom">]><quiz>&x;</quiz>`), "INVALID_XML");
    rejects(() => preview("moodle-xml", `<!entity x SYSTEM "file:///etc/passwd">`), "INVALID_XML");
    rejects(() => preview("moodle-xml", "<quiz><question></quiz>"), "INVALID_XML");
  });
});

describe("JSON questions and limits", () => {
  it("validates each entry of a JSON array", () => {
    const { valid, errors } = preview("json", JSON.stringify([
      { type: "written", text: "Explain closures", topic: "JS", difficulty: 2, marks: 5, options: [] },
      { type: "single", text: "Two right answers", topic: "JS", difficulty: 1, marks: 1,
        options: [{ id: "a", text: "x", isCorrect: true }, { id: "b", text: "y", isCorrect: true }] },
      { type: "single", text: "Same ids", topic: "JS", difficulty: 1, marks: 1,
        options: [{ id: "a", text: "x", isCorrect: true }, { id: "a", text: "y", isCorrect: false }] },
    ]));
    expect(valid.map(({ row }) => row)).toEqual([1]);
    expect(errors.map(({ row }) => row)).toEqual([2, 3]);
  });

  it("refuses JSON that is not an array or does not parse", () => {
    rejects(() => preview("json", "{\"text\":\"one\"}"), "INVALID_JSON");
    rejects(() => preview("json", "[not json"), "INVALID_JSON");
  });

  it("needs between 1 and 500 questions", () => {
    rejects(() => preview("json", "[]"), "IMPORT_LIMIT");
    rejects(() => preview("csv", "question,optionA,optionB,answer\n"), "IMPORT_LIMIT");
    const many = Array.from({ length: 501 }, (_, i) => ({ type: "written", text: "Q" + i, topic: "T", difficulty: 1, marks: 1, options: [] }));
    rejects(() => preview("json", JSON.stringify(many)), "IMPORT_LIMIT");
    expect(preview("json", JSON.stringify(many.slice(0, 500))).valid).toHaveLength(500);
  });
});
