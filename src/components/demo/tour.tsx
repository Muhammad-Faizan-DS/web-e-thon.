"use client";
import * as React from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, CircleAlert, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  CODING, DEMO_EXAM, HANDWRITTEN, MCQS, PRACTICE, SAMPLE_TYPED, TYPED, VIVA,
  type DemoGrade, type McqId,
} from "@/lib/demo-exam";
import { cn } from "@/lib/utils";
import { CreditList, requestGrade, Score, SourceBadge, type GradeState } from "./shared";

/**
 * The public 3-minute demo (PRD §24.16): one fictional exam told through three roles. The candidate answers (MCQ, typed,
 * handwritten and coding samples), a viva asks a follow-up, the examiner reviews criterion-level credit and approves the
 * feedback, the student opens the result and tries a practice question. All state lives in this browser tab
 * (sessionStorage) and Reset clears it; the server stores nothing.
 */

type SampleKind = "mcq" | "typed" | "handwritten" | "coding";
type Session = {
  step: number;
  sample: SampleKind;
  mcq: Partial<Record<McqId, string>>;
  mcqGrades: Partial<Record<McqId, DemoGrade>>;
  typed: string;
  typedGrade: DemoGrade | null;
  manual: boolean;
  transcript: string;
  handGrade: DemoGrade | null;
  handFor: string;
  submission: (typeof CODING.submissions)[number]["id"];
  viva: string;
  vivaChecked: boolean;
  review: { marks: Record<string, number> | null; feedback: string; approved: boolean };
  practice: string | null;
};

const FRESH: Session = {
  step: 0, sample: "typed", mcq: {}, mcqGrades: {}, typed: "", typedGrade: null, manual: false,
  transcript: HANDWRITTEN.asRead, handGrade: null, handFor: "", submission: "plain", viva: "", vivaChecked: false,
  review: { marks: null, feedback: "", approved: false }, practice: null,
};
const STORE = "fairmark-demo-v1";

const STEPS = [
  { role: "Candidate", title: "Answer the exam" },
  { role: "Candidate", title: "Viva follow-up" },
  { role: "Examiner", title: "Review and approve" },
  { role: "Student", title: "Open the result" },
  { role: "Student", title: "Practise" },
] as const;

const codingMarks = (id: Session["submission"]) => {
  const submission = CODING.submissions.find((entry) => entry.id === id)!;
  return CODING.tests.reduce((total, test, index) => total + (submission.results[index].pass ? test.marks : 0), 0);
};
const vivaRight = (text: string) => {
  const value = Number(text.replace(/[%\s]/g, "").replace(",", "."));
  if (!Number.isFinite(value)) return false;
  return VIVA.accept.some((accepted) => Math.abs(value - accepted) < 0.005 || Math.abs(value - accepted * 100) < 0.5);
};

function useSession() {
  const [session, setSession] = React.useState<Session>(FRESH);
  const [loaded, setLoaded] = React.useState(false);
  React.useEffect(() => {
    try {
      const saved = sessionStorage.getItem(STORE);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- restore this tab's demo once, after hydration
      if (saved) setSession({ ...FRESH, ...JSON.parse(saved) as Partial<Session> });
    } catch { /* a broken saved session just starts fresh */ }
    setLoaded(true);
  }, []);
  React.useEffect(() => {
    if (!loaded) return;
    try { sessionStorage.setItem(STORE, JSON.stringify(session)); } catch { /* storage full or blocked: the demo still works in memory */ }
  }, [session, loaded]);
  const update = React.useCallback((change: Partial<Session> | ((current: Session) => Partial<Session>)) =>
    setSession((current) => ({ ...current, ...(typeof change === "function" ? change(current) : change) })), []);
  const reset = React.useCallback(() => {
    try { sessionStorage.removeItem(STORE); } catch { /* nothing saved */ }
    setSession(FRESH);
  }, []);
  return { session, update, reset, loaded };
}

export function DemoTour() {
  const { session, update, reset, loaded } = useSession();
  const heading = React.useRef<HTMLHeadingElement>(null);
  const go = (step: number) => {
    update({ step });
    requestAnimationFrame(() => heading.current?.focus());
  };
  const step = STEPS[session.step];

  return (
    <div className="mx-auto max-w-[60rem] px-5 py-10 sm:px-8 md:py-14">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-[13px] font-semibold tracking-wide text-primary uppercase">Try the 3-minute demo</p>
          <h1 className="display mt-2 text-[clamp(1.8rem,4vw,2.6rem)]">{DEMO_EXAM.title}</h1>
          <p className="mt-2 max-w-[60ch] text-[15px] text-muted-foreground">
            {DEMO_EXAM.note}. Everything you type stays in this tab; nothing is saved to an account.
          </p>
        </div>
        <Button variant="outline" onClick={() => { reset(); requestAnimationFrame(() => heading.current?.focus()); }}>
          <RotateCcw aria-hidden /> Reset demo
        </Button>
      </div>

      <div className="tone-field tone-sun mt-6 px-5 py-4 text-[15px]"><strong className="font-semibold">The case.</strong> {DEMO_EXAM.scenario}</div>

      <nav aria-label="Demo steps" className="mt-8">
        <ol className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 sm:mx-0 sm:grid sm:grid-cols-5 sm:overflow-visible sm:px-0">
          {STEPS.map((entry, index) => (
            <li key={entry.title} className="min-w-[9.5rem] sm:min-w-0">
              <button type="button" onClick={() => go(index)} aria-current={index === session.step ? "step" : undefined}
                className={cn("flex min-h-11 w-full flex-col items-start rounded-xl border-2 px-3 py-2 text-left transition-colors duration-150",
                  index === session.step ? "border-[var(--sticker-line)] bg-surface shadow-[var(--pop-shadow-sm)]" : "border-border bg-background hover:bg-surface-2")}>
                <span className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{index + 1} · {entry.role}</span>
                <span className="text-[14px] font-medium">{entry.title}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>

      {!loaded ? <div aria-busy="true" aria-label="Loading the demo" className="sticker-card mt-6 h-96 animate-pulse motion-reduce:animate-none" /> :
      <section aria-labelledby="demo-step" className="sticker-card mt-6 p-5 sm:p-7">
        <p className="text-[12px] font-semibold tracking-wide text-muted-foreground uppercase">You are the {step.role.toLowerCase()}</p>
        <h2 id="demo-step" ref={heading} tabIndex={-1} className="mt-1 text-[22px] font-semibold tracking-[-0.02em] outline-none">{step.title}</h2>
        <div className="mt-5">
          {session.step === 0 && <AnswerStep session={session} update={update} />}
          {session.step === 1 && <VivaStep session={session} update={update} />}
          {session.step === 2 && <ExaminerStep session={session} update={update} go={go} />}
          {session.step === 3 && <ResultStep session={session} go={go} />}
          {session.step === 4 && <PracticeStep session={session} update={update} />}
        </div>
        <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
          <Button variant="ghost" disabled={session.step === 0} onClick={() => go(session.step - 1)}><ArrowLeft aria-hidden /> Back</Button>
          {session.step < STEPS.length - 1
            ? <Button onClick={() => go(session.step + 1)}>Next: {STEPS[session.step + 1].title} <ArrowRight aria-hidden /></Button>
            : <Link href="/demo/compare" className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3.5 text-sm font-medium text-primary-foreground hover:bg-primary-hover">
                Next: Compare two answers <ArrowRight className="size-4" aria-hidden />
              </Link>}
        </div>
      </section>}
    </div>
  );
}

type StepProps = { session: Session; update: (change: Partial<Session> | ((current: Session) => Partial<Session>)) => void };

const SAMPLES: Array<{ id: SampleKind; label: string; marks: number }> = [
  { id: "mcq", label: "Multiple choice", marks: 4 },
  { id: "typed", label: "Typed answer", marks: TYPED.marks },
  { id: "handwritten", label: "Handwritten", marks: HANDWRITTEN.marks },
  { id: "coding", label: "Coding", marks: CODING.marks },
];

function AnswerStep({ session, update }: StepProps) {
  return (
    <div>
      <div role="radiogroup" aria-label="Question type" className="flex flex-wrap gap-2">
        {SAMPLES.map((sample) => {
          const on = session.sample === sample.id;
          return (
            <button key={sample.id} type="button" role="radio" aria-checked={on} onClick={() => update({ sample: sample.id })}
              onKeyDown={(event) => {
                const at = SAMPLES.findIndex((entry) => entry.id === session.sample);
                const move = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
                if (!move) return;
                event.preventDefault();
                const next = SAMPLES[(at + move + SAMPLES.length) % SAMPLES.length];
                update({ sample: next.id });
                (event.currentTarget.parentElement?.querySelectorAll("button")[SAMPLES.indexOf(next)] as HTMLButtonElement | undefined)?.focus();
              }}
              tabIndex={on ? 0 : -1}
              className={cn("min-h-11 rounded-full border-2 px-4 text-[14px] font-medium transition-colors duration-150",
                on ? "border-[var(--sticker-line)] bg-primary-soft text-foreground" : "border-border bg-surface text-muted-foreground hover:text-foreground")}>
              {sample.label} <span className="text-muted-foreground tabular-nums">· {sample.marks} marks</span>
            </button>
          );
        })}
      </div>
      <div className="mt-6">
        {session.sample === "mcq" && <McqPanel session={session} update={update} />}
        {session.sample === "typed" && <TypedPanel session={session} update={update} />}
        {session.sample === "handwritten" && <HandwrittenPanel session={session} update={update} />}
        {session.sample === "coding" && <CodingPanel session={session} update={update} />}
      </div>
    </div>
  );
}

function McqPanel({ session, update }: StepProps) {
  const [state, setState] = React.useState<"idle" | "loading" | "error">("idle");
  const [message, setMessage] = React.useState("");
  const all = MCQS.every((question) => session.mcq[question.id]);
  async function submit() {
    setState("loading");
    const grades: Partial<Record<McqId, DemoGrade>> = {};
    for (const question of MCQS) {
      const result = await requestGrade(question.id, session.mcq[question.id]!);
      if (result.status !== "done") { setState("error"); setMessage(result.status === "error" ? result.message : ""); return; }
      grades[question.id] = result.grade;
    }
    update({ mcqGrades: grades });
    setState("idle");
  }
  return (
    <div className="grid gap-5">
      {MCQS.map((question, index) => {
        const grade = session.mcqGrades[question.id];
        return (
          <fieldset key={question.id} className="rounded-xl border border-border p-4">
            <legend className="px-1 text-[15px] font-medium">Q{index + 1}. {question.prompt} <span className="text-muted-foreground">({question.marks} marks)</span></legend>
            <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
              {question.options.map((option) => (
                <label key={option.key} className={cn("flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border px-3 text-[14px]",
                  session.mcq[question.id] === option.key ? "border-primary bg-primary-soft" : "border-border hover:bg-surface-2")}>
                  <input type="radio" name={question.id} value={option.key} checked={session.mcq[question.id] === option.key}
                    onChange={() => update((current) => ({ mcq: { ...current.mcq, [question.id]: option.key }, mcqGrades: { ...current.mcqGrades, [question.id]: undefined } }))}
                    className="size-4 accent-[var(--primary)]" />
                  <span className="font-semibold">{option.key.toUpperCase()}</span> {option.text}
                </label>
              ))}
            </div>
            <div aria-live="polite">
              {grade && (
                <p className="mt-3 flex flex-wrap items-center gap-2 text-[14px]">
                  <SourceBadge source={grade.source} />
                  <span className="font-semibold tabular-nums">{grade.total} / {grade.max}</span>
                  <span className="text-muted-foreground">{grade.total === grade.max ? "Correct." : question.why}</span>
                </p>
              )}
            </div>
          </fieldset>
        );
      })}
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={submit} disabled={!all || state === "loading"}>{state === "loading" ? "Marking…" : "Submit both answers"}</Button>
        {!all && <span className="text-[13px] text-muted-foreground">Pick an option for both questions.</span>}
        <span role="alert" className="text-[13px] text-danger">{state === "error" ? message : ""}</span>
      </div>
    </div>
  );
}

function TypedPanel({ session, update }: StepProps) {
  const [state, setState] = React.useState<GradeState>({ status: "idle" });
  const grade = session.typedGrade;
  async function submit(text = session.typed) {
    setState({ status: "loading" });
    const result = await requestGrade("q3", text);
    setState(result);
    if (result.status === "done") update({ typedGrade: result.grade, manual: false, review: { marks: null, feedback: result.grade.feedback, approved: false } });
  }
  return (
    <div className="grid gap-4">
      <p className="text-[15px] font-medium">Q3. {TYPED.prompt} <span className="text-muted-foreground">({TYPED.marks} marks)</span></p>
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <span className="text-muted-foreground">Fill in a sample:</span>
        {SAMPLE_TYPED.map((sample) => (
          <Button key={sample.id} size="sm" variant="outline" onClick={() => update({ typed: sample.text })}>{sample.label}</Button>
        ))}
      </div>
      <label className="grid gap-1.5">
        <span className="text-[13px] font-medium">Your answer (English, Roman Urdu or a mix)</span>
        <textarea value={session.typed} maxLength={1500} rows={5}
          onChange={(event) => update({ typed: event.target.value })}
          className="w-full rounded-lg border border-input bg-surface px-3 py-2 text-[15px] leading-relaxed focus-visible:outline-2 focus-visible:outline-ring"
          placeholder="Write your own answer, or fill in a sample above." />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => submit()} disabled={!session.typed.trim() || state.status === "loading"}>
          {state.status === "loading" ? "Marking…" : "Submit for marking"}
        </Button>
        <span className="text-[13px] text-muted-foreground">A sample gets its prepared result; your own words are marked fresh.</span>
      </div>
      <div aria-live="polite" className="grid gap-3">
        {state.status === "error" && (
          <div role="alert" className="rounded-xl border border-warning/40 bg-warning-soft p-4 text-[14px]">
            <p className="flex items-center gap-2 font-semibold"><CircleAlert className="size-4" aria-hidden /> {state.message}</p>
            {(state.code === "DEMO_AI_OFF" || state.code === "GENERATOR_BUSY" || state.code === "DEMO_LIMIT" || state.code.startsWith("GENERATOR")) && (
              <div className="mt-3 flex flex-wrap gap-2">
                {SAMPLE_TYPED.map((sample) => (
                  <Button key={sample.id} size="sm" variant="outline" onClick={() => { update({ typed: sample.text }); void submit(sample.text); }}>Mark the {sample.label.toLowerCase()}</Button>
                ))}
                <Button size="sm" variant="secondary" onClick={() => {
                  update({ manual: true, typedGrade: null, review: { marks: null, feedback: "", approved: false } });
                  setState({ status: "idle" });
                }}>Send my answer to manual review</Button>
              </div>
            )}
          </div>
        )}
        {session.manual && !grade && (
          <p className="rounded-xl border border-border bg-surface-2 p-4 text-[14px]">
            Sent to manual review. No AI mark: the examiner marks it by hand against the rubric in step 3.
          </p>
        )}
        {grade && (
          <div className="grid gap-3">
            <div className="flex flex-wrap items-center gap-3"><Score total={grade.total} max={grade.max} /><SourceBadge source={grade.source} model={grade.model} />
              <span className="text-[13px] text-muted-foreground">A suggestion for the examiner, not yet a result.</span></div>
            <CreditList grade={grade} />
          </div>
        )}
      </div>
    </div>
  );
}

/** A drawn, fictional scan: two handwritten lines, with the digit the reader was unsure of boxed. */
function PageCrop() {
  return (
    <svg viewBox="0 0 520 170" role="img" aria-labelledby="scan-title" className="w-full rounded-lg border border-border bg-[#fffdf6]">
      <title id="scan-title">Scanned answer page, cropped to Q4. Line 1: Precision = 8 / 10 = 0.8. Line 2: Recall = ? / 20 = 0.4, where the first digit is smudged and could be an 8 or a 3.</title>
      {[50, 100, 150].map((y) => <line key={y} x1="10" x2="510" y1={y} y2={y} stroke="#b9cfe6" strokeWidth="1" />)}
      <line x1="44" x2="44" y1="0" y2="170" stroke="#f2a3a3" strokeWidth="1" />
      <g fill="#1d2a5a" style={{ fontFamily: "'Segoe Print','Bradley Hand','Comic Sans MS',cursive", fontSize: 22 }}>
        <text x="56" y="44" transform="rotate(-0.6 56 44)">Precision = 8 / 10 = 0.8  (out of the flagged ones)</text>
        <text x="142" y="94" textAnchor="end">Recall =</text>
        <text x="158" y="94" textAnchor="middle" opacity="0.55">8</text>
        <text x="174" y="94">/ 20 = 0.4  (out of all the fraud orders)</text>
      </g>
      <rect x="145" y="70" width="26" height="32" rx="4" fill="none" stroke="var(--sun)" strokeWidth="2.5" strokeDasharray="5 3" />
      <text x="145" y="124" fontSize="12" fill="#7a5000">reader: “3”? 41% sure</text>
    </svg>
  );
}

function HandwrittenPanel({ session, update }: StepProps) {
  const [state, setState] = React.useState<GradeState>({ status: "idle" });
  const grade = session.handGrade;
  const stale = grade !== null && session.handFor !== session.transcript;
  async function rerun() {
    setState({ status: "loading" });
    const result = await requestGrade("q4", session.transcript);
    setState(result);
    if (result.status === "done") update({ handGrade: result.grade, handFor: session.transcript });
  }
  const unsure = session.transcript.split("\n")[HANDWRITTEN.uncertain.line - 1]?.includes(`= ${HANDWRITTEN.uncertain.read} /`);
  return (
    <div className="grid gap-4">
      <p className="text-[15px] font-medium">Q4. {HANDWRITTEN.prompt} <span className="text-muted-foreground">({HANDWRITTEN.marks} marks)</span></p>
      <PageCrop />
      {unsure && (
        <p className="flex flex-wrap items-center gap-2 rounded-lg bg-sun-soft px-3 py-2 text-[14px] text-foreground">
          <CircleAlert className="size-4 text-sun-ink" aria-hidden />
          Line {HANDWRITTEN.uncertain.line}: the page reader read “{HANDWRITTEN.uncertain.read}” but was only {Math.round(HANDWRITTEN.uncertain.confidence * 100)}% sure. Compare it with the scan.
          <Button size="sm" variant="outline" onClick={() => update({ transcript: HANDWRITTEN.corrected })}>Correct it to “{HANDWRITTEN.uncertain.likely}”</Button>
        </p>
      )}
      <label className="grid gap-1.5">
        <span className="text-[13px] font-medium">Transcription (editable: the mark follows what you confirm here)</span>
        <textarea value={session.transcript} rows={3} maxLength={1500} onChange={(event) => update({ transcript: event.target.value })}
          className="w-full rounded-lg border border-input bg-surface px-3 py-2 font-mono text-[14px] leading-relaxed focus-visible:outline-2 focus-visible:outline-ring" />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={rerun} disabled={!session.transcript.trim() || state.status === "loading"}>
          {state.status === "loading" ? "Reviewing…" : grade ? "Re-run rubric review" : "Run rubric review"}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => { update({ transcript: HANDWRITTEN.asRead, handGrade: null }); setState({ status: "idle" }); }}>Restore what the reader saw</Button>
      </div>
      <div aria-live="polite" className="grid gap-3">
        {state.status === "error" && (
          <p role="alert" className="rounded-xl border border-warning/40 bg-warning-soft p-4 text-[14px]">
            {state.message} The two prepared transcriptions (as read, and with the digit corrected) always work.
          </p>
        )}
        {grade && (
          <>
            <div className="flex flex-wrap items-center gap-3"><Score total={grade.total} max={grade.max} /><SourceBadge source={grade.source} model={grade.model} />
              {stale && <span className="text-[13px] font-medium text-warning">The transcription changed since this review: re-run it.</span>}</div>
            <CreditList grade={grade} />
          </>
        )}
      </div>
    </div>
  );
}

function CodingPanel({ session, update }: StepProps) {
  const submission = CODING.submissions.find((entry) => entry.id === session.submission)!;
  const marks = codingMarks(session.submission);
  return (
    <div className="grid gap-4">
      <p className="text-[15px] font-medium">Q5. {CODING.prompt} <span className="text-muted-foreground">({CODING.marks} marks)</span></p>
      <div role="radiogroup" aria-label="Prepared submission" className="flex flex-wrap gap-2">
        {CODING.submissions.map((entry) => (
          <label key={entry.id} className={cn("flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-[14px]",
            session.submission === entry.id ? "border-primary bg-primary-soft" : "border-border hover:bg-surface-2")}>
            <input type="radio" name="submission" checked={session.submission === entry.id} onChange={() => update({ submission: entry.id })} className="size-4 accent-[var(--primary)]" />
            {entry.label}
          </label>
        ))}
      </div>
      <pre className="overflow-x-auto rounded-lg border border-border bg-surface-2 px-4 py-3 text-[13px] leading-relaxed"><code>{submission.code}</code></pre>
      <div aria-live="polite">
        <div className="flex flex-wrap items-center gap-3"><Score total={marks} max={CODING.marks} /><SourceBadge source="demo_replay" />
          <span className="text-[13px] text-muted-foreground">{CODING.runNote}</span></div>
        <table className="mt-3 w-full border-separate border-spacing-0 overflow-hidden rounded-xl border border-border text-left text-[14px]">
          <caption className="sr-only">Teacher&apos;s tests for {submission.label}</caption>
          <thead className="bg-surface-2 text-[12px] text-muted-foreground uppercase">
            <tr><th scope="col" className="px-3 py-2 font-semibold">Test</th><th scope="col" className="px-3 py-2 font-semibold">Result</th><th scope="col" className="px-3 py-2 text-right font-semibold">Marks</th></tr>
          </thead>
          <tbody>
            {CODING.tests.map((test, index) => {
              const result = submission.results[index];
              return (
                <tr key={test.name} className="align-top">
                  <td className="border-t border-border px-3 py-2"><code className="font-mono text-[13px]">{test.name}</code><p className="text-[12px] text-muted-foreground">{test.why}</p></td>
                  <td className="border-t border-border px-3 py-2">
                    <span className={cn("inline-flex items-center gap-1 font-medium", result.pass ? "text-success" : "text-danger")}>
                      {result.pass ? <Check className="size-4" aria-hidden /> : <X className="size-4" aria-hidden />}{result.pass ? "Pass" : "Fail"}
                    </span>
                    <p className="font-mono text-[12px] text-muted-foreground">{result.output}</p>
                  </td>
                  <td className="border-t border-border px-3 py-2 text-right tabular-nums">{result.pass ? test.marks : 0} / {test.marks}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function VivaStep({ session, update }: StepProps) {
  const right = vivaRight(session.viva);
  return (
    <div className="grid gap-4">
      <p className="text-[14px] text-muted-foreground">After a typed answer, a short viva checks the idea transferred. This follow-up is checked by its number, no AI needed.</p>
      <p className="tone-field tone-sky px-4 py-3 text-[15px] font-medium">{VIVA.question}</p>
      <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); update({ vivaChecked: true }); }}>
        <label className="grid gap-1.5">
          <span className="text-[13px] font-medium">Your answer (a decimal or a percentage)</span>
          <input value={session.viva} onChange={(event) => update({ viva: event.target.value, vivaChecked: false })} inputMode="decimal" maxLength={12}
            className="h-11 w-44 rounded-lg border border-input bg-surface px-3 text-[15px] focus-visible:outline-2 focus-visible:outline-ring" />
        </label>
        <Button type="submit" size="lg" disabled={!session.viva.trim()}>Check</Button>
      </form>
      <div aria-live="polite">
        {session.vivaChecked && (
          <p className={cn("flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-[14px]", right ? "bg-success-soft" : "bg-warning-soft")}>
            <SourceBadge source="auto" />
            {right ? "Right. " : "Not quite. "}{VIVA.explain}
          </p>
        )}
      </div>
    </div>
  );
}

function ExaminerStep({ session, update, go }: StepProps & { go: (step: number) => void }) {
  const suggestion = session.typedGrade;
  if (!suggestion && !session.manual) {
    return (
      <div className="rounded-xl border border-dashed border-border-strong p-6 text-center">
        <p className="text-[15px] font-medium">Nothing to review yet.</p>
        <p className="mt-1 text-[14px] text-muted-foreground">Submit the typed answer (Q3) as the candidate first, or send it to manual review.</p>
        <Button className="mt-4" variant="outline" onClick={() => { update({ sample: "typed" }); go(0); }}>Go to Q3</Button>
      </div>
    );
  }
  const marks = session.review.marks ?? Object.fromEntries(TYPED.criteria.map((criterion) => [criterion.key,
    suggestion?.criteria.find((entry) => entry.key === criterion.key)?.awarded ?? 0]));
  const total = Object.values(marks).reduce((sum, value) => sum + value, 0);
  const approved = session.review.approved;
  const setMark = (key: string, value: number) => update((current) => ({ review: { ...current.review, marks: { ...marks, [key]: value }, approved: false } }));
  return (
    <div className="grid gap-4">
      <div className="rounded-xl border border-border bg-surface-2 p-4 text-[14px]">
        <p className="font-medium">Candidate&apos;s answer to Q3</p>
        <p className="mt-1 whitespace-pre-wrap">{session.typed || "(empty)"}</p>
      </div>
      <p className="flex flex-wrap items-center gap-2 text-[14px] text-muted-foreground">
        {suggestion ? <>Suggested by <SourceBadge source={suggestion.source} model={suggestion.model} /> — you decide every mark.</> : "Manual review: no AI suggestion. Mark each criterion against the rubric."}
      </p>
      <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
        {TYPED.criteria.map((criterion) => {
          const line = suggestion?.criteria.find((entry) => entry.key === criterion.key);
          return (
            <li key={criterion.key} className="grid gap-1.5 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-[14px] font-medium">{criterion.label}</span>
                <label className="flex items-center gap-2 text-[13px]">
                  <span className="text-muted-foreground">Marks</span>
                  <select value={marks[criterion.key]} onChange={(event) => setMark(criterion.key, Number(event.target.value))}
                    className="h-9 rounded-md border border-input bg-surface px-2 tabular-nums">
                    {Array.from({ length: criterion.max + 1 }, (_, value) => <option key={value} value={value}>{value} / {criterion.max}</option>)}
                  </select>
                  <span className="sr-only">for {criterion.label}</span>
                </label>
              </div>
              {line?.evidence && <blockquote className="border-l-2 border-primary/50 pl-2.5 text-[13px] italic">&ldquo;{line.evidence}&rdquo;</blockquote>}
              {line && <p className="text-[13px] text-muted-foreground">{line.note}</p>}
              {line && line.awarded !== marks[criterion.key] && <p className="text-[12px] font-medium text-info">Changed from the suggested {line.awarded}.</p>}
            </li>
          );
        })}
      </ul>
      <label className="grid gap-1.5">
        <span className="text-[13px] font-medium">Feedback the student will see</span>
        <textarea rows={3} maxLength={600} value={session.review.feedback}
          onChange={(event) => update((current) => ({ review: { ...current.review, marks, feedback: event.target.value, approved: false } }))}
          className="w-full rounded-lg border border-input bg-surface px-3 py-2 text-[15px] focus-visible:outline-2 focus-visible:outline-ring" />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-[15px]">Q3 total <strong className="tabular-nums">{total} / {TYPED.marks}</strong></span>
        <Button disabled={!session.review.feedback.trim() || approved}
          onClick={() => update((current) => ({ review: { ...current.review, marks, approved: true } }))}>
          {approved ? <><Check aria-hidden /> Approved</> : "Approve marks and feedback"}
        </Button>
        {!session.review.feedback.trim() && <span className="text-[13px] text-muted-foreground">Write feedback before approving.</span>}
      </div>
      <p aria-live="polite" className="text-[14px] text-success">{approved ? "Approved. The student can now open the result (step 4)." : ""}</p>
    </div>
  );
}

function ResultStep({ session, go }: { session: Session; go: (step: number) => void }) {
  if (!session.review.approved) {
    return (
      <div className="rounded-xl border border-dashed border-border-strong p-6 text-center">
        <p className="text-[15px] font-medium">Your result is not released yet.</p>
        <p className="mt-1 text-[14px] text-muted-foreground">The examiner approves the marks and feedback first (step 3).</p>
        <Button className="mt-4" variant="outline" onClick={() => go(2)}>Go to the examiner</Button>
      </div>
    );
  }
  const q3 = Object.values(session.review.marks ?? {}).reduce((sum, value) => sum + value, 0);
  const rows: Array<{ label: string; marks: number | null; max: number; how: React.ReactNode }> = [
    ...MCQS.map((question, index) => ({ label: `Q${index + 1} · multiple choice`, marks: session.mcqGrades[question.id]?.total ?? null, max: question.marks,
      how: session.mcqGrades[question.id] ? <SourceBadge source="auto" /> : "Not answered" })),
    { label: "Q3 · typed", marks: q3, max: TYPED.marks, how: <span className="text-[13px]">Examiner-approved</span> },
    { label: "Q4 · handwritten", marks: session.handGrade?.total ?? null, max: HANDWRITTEN.marks,
      how: session.handGrade ? <SourceBadge source={session.handGrade.source} /> : "Rubric review not run" },
    { label: "Q5 · coding", marks: codingMarks(session.submission), max: CODING.marks, how: <SourceBadge source="demo_replay" /> },
  ];
  const total = rows.reduce((sum, row) => sum + (row.marks ?? 0), 0);
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-end gap-4">
        <Score total={total} max={DEMO_EXAM.totalMarks} className="text-[40px]" />
        <p className="pb-2 text-[14px] text-muted-foreground">Unanswered parts count as 0. Go back to any step to change them.</p>
      </div>
      <table className="w-full border-separate border-spacing-0 overflow-hidden rounded-xl border border-border text-left text-[14px]">
        <caption className="sr-only">Marks by question</caption>
        <thead className="bg-surface-2 text-[12px] text-muted-foreground uppercase">
          <tr><th scope="col" className="px-3 py-2 font-semibold">Question</th><th scope="col" className="px-3 py-2 font-semibold">How it was marked</th><th scope="col" className="px-3 py-2 text-right font-semibold">Marks</th></tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <td className="border-t border-border px-3 py-2">{row.label}</td>
              <td className="border-t border-border px-3 py-2 text-muted-foreground">{row.how}</td>
              <td className="border-t border-border px-3 py-2 text-right tabular-nums">{row.marks ?? "–"} / {row.max}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="tone-field tone-mint px-5 py-4">
        <p className="text-[13px] font-semibold">Feedback on Q3 from your examiner</p>
        <p className="mt-1 text-[15px]">{session.review.feedback}</p>
      </div>
    </div>
  );
}

function PracticeStep({ session, update }: StepProps) {
  const picked = session.practice;
  const right = picked === PRACTICE.answer;
  return (
    <div className="grid gap-4">
      <p className="text-[14px] text-muted-foreground">One practice question on precision versus recall, the idea most often mixed up in this exam. Practice never changes your mark.</p>
      <fieldset className="rounded-xl border border-border p-4">
        <legend className="px-1 text-[15px] font-medium">{PRACTICE.prompt}</legend>
        <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
          {PRACTICE.options.map((option) => (
            <label key={option.key} className={cn("flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border px-3 text-[14px]",
              picked === option.key ? (right ? "border-success bg-success-soft" : "border-warning bg-warning-soft") : "border-border hover:bg-surface-2")}>
              <input type="radio" name="practice" checked={picked === option.key} onChange={() => update({ practice: option.key })} className="size-4 accent-[var(--primary)]" />
              <span className="font-semibold">{option.key.toUpperCase()}</span> {option.text}
            </label>
          ))}
        </div>
      </fieldset>
      <p aria-live="polite" className="text-[14px]">{picked ? (right ? "Right. " : "Not quite. ") + PRACTICE.why : ""}</p>
      {right && (
        <p className="rounded-xl border border-border bg-surface-2 p-4 text-[14px]">
          That is the whole story: answer, viva, examiner review, released result, practice. Next, see whether the marker treats
          English and Roman Urdu alike in <Link href="/demo/compare" className="font-medium text-primary underline underline-offset-4">Compare two answers</Link>.
        </p>
      )}
    </div>
  );
}
