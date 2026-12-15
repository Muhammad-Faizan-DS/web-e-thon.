import { describe, expect, it } from "vitest";
import { checkQuestion, keyTerms, stem } from "../syllabus-check";

const taught = [
  { label: "Week 1", text: "Cell structure: the nucleus, mitochondria and the cell membrane." },
  { label: "Week 2", text: "Photosynthesis in chloroplasts: light reactions produce glucose and oxygen." },
];

describe("out-of-syllabus check", () => {
  it("stems plurals and verb forms and drops instruction words", () => {
    expect(["cells", "membranes", "studies", "reactions", "classes", "glass"].map(stem)).toEqual(["cell", "membrane", "study", "reaction", "class", "glass"]);
    expect([...keyTerms("Explain briefly why mitochondria are called the powerhouse of the cell. (4 marks)")]).toEqual(["mitochondria", "call", "powerhouse", "cell"]);
  });

  it("finds taught questions, partly taught ones and ones not found", () => {
    expect(checkQuestion({ topic: "Photosynthesis", text: "What do the light reactions in chloroplasts produce?" }, taught, ["Photosynthesis"]))
      .toMatchObject({ verdict: "taught", topicTaught: true });
    // Topic not on the list, but the terms are all there.
    expect(checkQuestion({ topic: "Organelles", text: "Which organelle holds the nucleus and membrane?" }, taught, []).verdict).toBe("partly");
    const genetics = checkQuestion({ topic: "Genetics", text: "Describe Mendel's law of segregation using a pea plant cross." }, taught, ["Photosynthesis"]);
    expect(genetics).toMatchObject({ verdict: "not_found", topicTaught: false, found: 0 });
    expect(genetics.missing).toEqual(expect.arrayContaining(["genetic", "mendel", "segregation"]));
  });

  it("says where the matching terms were taught", () => {
    expect(checkQuestion({ topic: "Cells", text: "Name the cell membrane's job." }, taught, []).foundIn).toEqual(["Week 1"]);
  });
});

describe("out-of-syllabus check: word forms", () => {
  it("matches other forms of a taught word, not unrelated words that share a start", async () => {
    const { sameRoot } = await import("../syllabus-check");
    expect([sameRoot("algebra", "algebraic"), sameRoot("logical", "logic"), sameRoot("cell", "cellular"), sameRoot("mitochondria", "mito")])
      .toEqual([true, true, false, false]);
  });

  it("counts a topic taught under another form of its name", () => {
    const course = [{ label: "Course description", text: "Number sense, algebraic reasoning and checking your own work." }];
    expect(checkQuestion({ topic: "Algebra", text: "Algebra: what is 22 + 1?" }, course, ["Linear equations"]))
      .toMatchObject({ verdict: "taught", topicTaught: true, foundIn: ["Course description"] });
    expect(checkQuestion({ topic: "Logic", text: "Logic: what is 52 + 1?" }, course, []).verdict).toBe("not_found");
  });
});
