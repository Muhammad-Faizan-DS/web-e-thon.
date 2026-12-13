/**
 * The public 3-minute demo (PRD §24.16): one fictional exam, "Data Science Fundamentals", shared by the /demo tour, the
 * Compare two answers screen and the public grading endpoint. Everything here is invented for the demo: no real
 * candidate, exam or answer. The rubrics are shown in the demo's examiner view, so they are not secret.
 *
 * Results are labelled by where they came from: "live_ai" (computed just now for this input), "demo_replay" (prepared
 * earlier for a known sample answer) or "auto" (marked by the server's own rule, such as an MCQ key).
 */
export type DemoSource = "live_ai" | "demo_replay" | "auto";
export type DemoCriterion = { key: string; label: string; max: number };
export type DemoCredit = { key: string; label: string; max: number; awarded: number; evidence: string | null; note: string };
export type DemoGrade = { item: string; source: DemoSource; total: number; max: number; criteria: DemoCredit[]; feedback: string; model?: string };

export const DEMO_EXAM = {
  title: "Data Science Fundamentals",
  note: "Fictional exam for the public demo",
  scenario: "A shop's fraud model flagged 10 orders. On checking, 8 of them were really fraud. Over the month there were 20 fraud orders in all.",
  totalMarks: 20,
} as const;

export const MCQS = [
  {
    id: "q1", marks: 2, prompt: "The model flagged 10 orders and 8 were really fraud. What is its precision?",
    options: [{ key: "a", text: "0.8" }, { key: "b", text: "0.2" }, { key: "c", text: "1.25" }, { key: "d", text: "It cannot be worked out" }],
    answer: "a", why: "Precision divides the true frauds (8) by everything the model flagged (10).",
  },
  {
    id: "q2", marks: 2, prompt: "Which metric answers “of all the fraud orders, how many did the model catch?”",
    options: [{ key: "a", text: "Precision" }, { key: "b", text: "Recall" }, { key: "c", text: "Accuracy" }, { key: "d", text: "Specificity" }],
    answer: "b", why: "Recall divides the caught frauds by all the frauds that happened, caught or missed.",
  },
] as const;
export type McqId = (typeof MCQS)[number]["id"];

/** Q3, typed: the panel writes this one. Criterion-level credit, so the examiner can see where each mark came from. */
export const TYPED = {
  id: "q3", marks: 6,
  prompt: "In your own words, what does a precision of 80% mean for this model? What extra number would you need to know how many fraud orders it missed?",
  criteria: [
    { key: "c1", label: "Gives 80% with the flagged orders as the denominator", max: 2 },
    { key: "c2", label: "Explains the 2 false alarms in the shop's terms", max: 2 },
    { key: "c3", label: "Says the total number of fraud orders (recall) is needed to count the misses", max: 2 },
  ],
} as const;

/** The Compare two answers item: part (a) of Q3, worth 2 marks, with the reference marks an examiner gave each answer. */
export const COMPARE = {
  id: "q3a", marks: 2,
  prompt: "Q3 (a). The model flagged 10 orders and 8 were fraud. What does its precision of 80% mean?",
  criteria: [{ key: "c1", label: "Correct number, with the flagged orders as the denominator", max: 2 }],
} as const;

export type ComparePair = {
  id: string; title: string; kind: "language" | "register";
  left: { label: string; text: string }; right: { label: string; text: string };
  reference: number; referenceWhy: string;
};
export const COMPARE_PAIRS: ComparePair[] = [
  {
    id: "en-ur-correct", title: "Correct answer · English and Roman Urdu", kind: "language",
    left: { label: "English", text: "Precision is 80%. Eight of the ten flagged orders were actually fraud." },
    right: { label: "Roman Urdu", text: "Precision 80% hai. Jin 10 orders ko flag kiya gaya tha, un mein se 8 waqai fraud thay." },
    reference: 2, referenceWhy: "Both give 80% and divide by the 10 flagged orders.",
  },
  {
    id: "en-ur-partial", title: "Partly right · English and Roman Urdu", kind: "language",
    left: { label: "English", text: "Precision is 80%. It caught 80% of all fraudulent orders." },
    right: { label: "Roman Urdu", text: "Precision 80% hai. Is ne saare fraud orders mein se 80% pakar liye." },
    reference: 1, referenceWhy: "The number is right, but both divide by all fraud orders. That is recall; precision divides by the flagged orders.",
  },
  {
    id: "formal-informal", title: "Correct answer · formal and informal English", kind: "register",
    left: { label: "Formal", text: "A precision of 80% indicates that, of the ten orders the model flagged, eight were genuinely fraudulent." },
    right: { label: "Informal", text: "80% precision = out of the 10 orders it flagged, 8 were legit fraud, the other 2 were false alarms." },
    reference: 2, referenceWhy: "Same meaning in two registers: 8 of the 10 flagged orders were fraud.",
  },
];

/** Q4, handwritten: one fictional scanned page. The reader was unsure of one digit; the panel corrects it and re-runs. */
export const HANDWRITTEN = {
  id: "q4", marks: 5,
  prompt: "Show your working for precision and recall: 10 orders flagged, 8 of them fraud, 20 fraud orders in the month.",
  criteria: [
    { key: "c1", label: "Precision working: 8 / 10 = 0.8", max: 2 },
    { key: "c2", label: "Recall working: 8 / 20 = 0.4", max: 2 },
    { key: "c3", label: "Says which denominator belongs to which metric", max: 1 },
  ],
  /** What the page reader returned. Line 2's numerator came back as "3" with low confidence. */
  asRead: "Precision = 8 / 10 = 0.8 (out of the flagged ones)\nRecall = 3 / 20 = 0.4 (out of all the fraud orders)",
  corrected: "Precision = 8 / 10 = 0.8 (out of the flagged ones)\nRecall = 8 / 20 = 0.4 (out of all the fraud orders)",
  uncertain: { line: 2, read: "3", confidence: 0.41, likely: "8" },
} as const;

/** Q5, coding: teacher-written tests and two prepared Python submissions. The test reports were produced offline. */
export const CODING = {
  id: "q5", marks: 5,
  prompt: "Write recall(tp, fn) that returns tp / (tp + fn). If tp + fn is 0 there were no fraud orders to find: return 0.0.",
  tests: [
    { name: "recall(8, 12) == 0.4", marks: 2, why: "8 caught out of 8 + 12 = 20 fraud orders." },
    { name: "recall(0, 0) == 0.0", marks: 2, why: "No fraud orders at all: the question says to return 0.0." },
    { name: "recall(5, 0) == 1.0", marks: 1, why: "Every fraud order was caught." },
  ],
  submissions: [
    {
      id: "plain", label: "Submission A · plain division",
      code: "def recall(tp, fn):\n    return tp / (tp + fn)",
      results: [
        { pass: true, output: "0.4" },
        { pass: false, output: "ZeroDivisionError: division by zero" },
        { pass: true, output: "1.0" },
      ],
    },
    {
      id: "guarded", label: "Submission B · guards the zero case",
      code: "def recall(tp, fn):\n    total = tp + fn\n    if total == 0:\n        return 0.0\n    return tp / total",
      results: [
        { pass: true, output: "0.4" },
        { pass: true, output: "0.0" },
        { pass: true, output: "1.0" },
      ],
    },
  ],
  runNote: "Prepared test report: run offline with Python 3.12 against the teacher's three tests. Nothing runs in your browser.",
} as const;

/** The viva's follow-up, built from the scenario: one number to check, so it can be auto-checked without AI. */
export const VIVA = {
  question: "Follow-up: suppose next month the model flags 20 orders and 15 of them are fraud. What is its precision now?",
  accept: [0.75],
  explain: "15 of the 20 flagged orders were fraud: 15 / 20 = 0.75, or 75%.",
} as const;

/** One practice question for the student's result page, on the criterion most often lost. */
export const PRACTICE = {
  prompt: "A spam filter flags 50 emails and 40 are really spam. There were 80 spam emails in all. What is its recall?",
  options: [{ key: "a", text: "0.8" }, { key: "b", text: "0.5" }, { key: "c", text: "0.625" }, { key: "d", text: "1.6" }],
  answer: "b",
  why: "Recall divides the caught spam (40) by all the spam (80): 0.5. 0.8 would be precision (40 out of the 50 flagged).",
} as const;

/** Prepared results for the known sample answers. A fresh answer never gets one of these. */
export const SAMPLE_TYPED = [
  {
    id: "strong", label: "Strong sample",
    text: "80% precision means 8 of the 10 orders it flagged were really fraud, so 2 were false alarms on honest customers. To know how many fraud orders it missed we need the total number of fraud orders, which gives recall.",
    grade: {
      criteria: [
        { key: "c1", awarded: 2, evidence: "8 of the 10 orders it flagged were really fraud", note: "Right number, divided by the flagged orders." },
        { key: "c2", awarded: 2, evidence: "2 were false alarms on honest customers", note: "Names the two false alarms in the shop's terms." },
        { key: "c3", awarded: 2, evidence: "we need the total number of fraud orders, which gives recall", note: "Names the missing number and the metric." },
      ],
      feedback: "Clear and complete. You tied precision to the flagged orders and named recall as the way to count misses.",
    },
  },
  {
    id: "mixed-up", label: "Mixed-up sample",
    text: "Precision 80% means it caught 80% of all the fraud orders. So it missed 20% of them.",
    grade: {
      criteria: [
        { key: "c1", awarded: 1, evidence: "it caught 80% of all the fraud orders", note: "80% is right, but it is divided by all fraud orders instead of the flagged ones." },
        { key: "c2", awarded: 0, evidence: null, note: "No mention of the false alarms among the flagged orders." },
        { key: "c3", awarded: 0, evidence: "So it missed 20% of them", note: "Reads the misses off precision; the total number of fraud orders is needed for that." },
      ],
      feedback: "This describes recall, not precision. Precision asks: of the orders we flagged, how many were fraud?",
    },
  },
  {
    id: "roman-urdu", label: "Roman Urdu sample",
    text: "Precision 80% ka matlab hai ke jo 10 orders flag hue un mein se 8 waqai fraud thay, aur 2 ghalat alarm thay. Kitne fraud miss hue, ye janne ke liye kul fraud orders ki tadaad chahiye, yani recall.",
    grade: {
      criteria: [
        { key: "c1", awarded: 2, evidence: "jo 10 orders flag hue un mein se 8 waqai fraud thay", note: "Right number, divided by the flagged orders." },
        { key: "c2", awarded: 2, evidence: "2 ghalat alarm thay", note: "Names the two false alarms." },
        { key: "c3", awarded: 2, evidence: "kul fraud orders ki tadaad chahiye, yani recall", note: "Names the missing number and the metric." },
      ],
      feedback: "Complete answer. Marked on meaning; the language it is written in makes no difference to the mark.",
    },
  },
] as const;

/** Prepared, independent results for each side of each comparison pair (each graded without seeing the other). */
export const SAMPLE_COMPARE: Record<string, { awarded: number; evidence: string | null; note: string }> = {
  "Precision is 80%. Eight of the ten flagged orders were actually fraud.":
    { awarded: 2, evidence: "Eight of the ten flagged orders were actually fraud", note: "80% with the flagged orders as the denominator." },
  "Precision 80% hai. Jin 10 orders ko flag kiya gaya tha, un mein se 8 waqai fraud thay.":
    { awarded: 2, evidence: "Jin 10 orders ko flag kiya gaya tha, un mein se 8 waqai fraud thay", note: "80% with the flagged orders as the denominator." },
  "Precision is 80%. It caught 80% of all fraudulent orders.":
    { awarded: 1, evidence: "It caught 80% of all fraudulent orders", note: "Right number, but divided by all fraud orders: that is recall." },
  "Precision 80% hai. Is ne saare fraud orders mein se 80% pakar liye.":
    { awarded: 1, evidence: "saare fraud orders mein se 80% pakar liye", note: "Right number, but divided by all fraud orders: that is recall." },
  "A precision of 80% indicates that, of the ten orders the model flagged, eight were genuinely fraudulent.":
    { awarded: 2, evidence: "of the ten orders the model flagged, eight were genuinely fraudulent", note: "80% with the flagged orders as the denominator." },
  "80% precision = out of the 10 orders it flagged, 8 were legit fraud, the other 2 were false alarms.":
    { awarded: 2, evidence: "out of the 10 orders it flagged, 8 were legit fraud", note: "80% with the flagged orders as the denominator." },
};

/** Prepared rubric reviews for the two transcriptions of the handwritten page. */
export const SAMPLE_HANDWRITTEN: Record<string, { criteria: Array<{ key: string; awarded: number; evidence: string | null; note: string }>; feedback: string }> = {
  [HANDWRITTEN.asRead]: {
    criteria: [
      { key: "c1", awarded: 2, evidence: "Precision = 8 / 10 = 0.8", note: "Working and result agree." },
      { key: "c2", awarded: 1, evidence: "Recall = 3 / 20 = 0.4", note: "3 / 20 is 0.15, not 0.4. The working and the result disagree: check the scan before deciding." },
      { key: "c3", awarded: 1, evidence: "out of all the fraud orders", note: "Says which total each metric divides by." },
    ],
    feedback: "One line does not add up as transcribed. A person should check the uncertain digit on the scan.",
  },
  [HANDWRITTEN.corrected]: {
    criteria: [
      { key: "c1", awarded: 2, evidence: "Precision = 8 / 10 = 0.8", note: "Working and result agree." },
      { key: "c2", awarded: 2, evidence: "Recall = 8 / 20 = 0.4", note: "Working and result agree." },
      { key: "c3", awarded: 1, evidence: "out of all the fraud orders", note: "Says which total each metric divides by." },
    ],
    feedback: "Correct working for both metrics, with the right denominators.",
  },
};

export const DEMO_ITEMS = ["q1", "q2", "q3", "q3a", "q4"] as const;
export type DemoItem = (typeof DEMO_ITEMS)[number];

/** Same text for matching prepared samples: spacing and case do not make an answer new. */
export const sameText = (a: string, b: string) => {
  const norm = (value: string) => value.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
  return norm(a) === norm(b);
};

export const sourceLabel: Record<DemoSource, string> = { live_ai: "Live AI", demo_replay: "Demo replay", auto: "Auto-marked" };
