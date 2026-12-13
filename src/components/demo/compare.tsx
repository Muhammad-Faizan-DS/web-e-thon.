"use client";
import * as React from "react";
import { CircleAlert, Equal, EqualNot, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { COMPARE, COMPARE_PAIRS, type DemoGrade } from "@/lib/demo-exam";
import { cn } from "@/lib/utils";
import { requestGrade, SourceBadge } from "./shared";

/**
 * Compare two answers (PRD §24.16, G10): equivalent answers in English and Roman Urdu, or formal and informal English.
 * The panel predicts each mark first; Reveal then grades each side in its own request, so the marker never sees the
 * paired answer, and shows both marks with the evidence on each side.
 */

type Side = { label: string; text: string };
type Reveal = { status: "idle" } | { status: "loading" } | { status: "done"; left: DemoGrade; right: DemoGrade } | { status: "error"; message: string };

const MARKS = Array.from({ length: COMPARE.marks + 1 }, (_, value) => value);

function Prediction({ id, side, value, onChange, disabled }: { id: string; side: string; value: number | null; onChange: (value: number) => void; disabled: boolean }) {
  return (
    <fieldset disabled={disabled} className="flex flex-wrap items-center gap-2">
      <legend className="sr-only">Your prediction for the {side} answer</legend>
      <span aria-hidden className="text-[13px] text-muted-foreground">Your prediction</span>
      {MARKS.map((mark) => (
        <label key={mark} className={cn("inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-lg border-2 px-2 text-[14px] font-semibold tabular-nums has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring",
          value === mark ? "border-[var(--sticker-line)] bg-sun-soft" : "border-border bg-surface hover:bg-surface-2", disabled && "cursor-default opacity-70")}>
          <input type="radio" name={`${id}-${side}`} className="sr-only" checked={value === mark} onChange={() => onChange(mark)} />
          {mark}<span className="sr-only"> out of {COMPARE.marks}</span>
        </label>
      ))}
    </fieldset>
  );
}

function SideResult({ side, grade, predicted }: { side: Side; grade: DemoGrade; predicted: number | null }) {
  const credit = grade.criteria[0];
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="display text-[26px] tabular-nums">{grade.total}<span className="text-[16px] text-muted-foreground"> / {grade.max}</span></span>
        <SourceBadge source={grade.source} model={grade.model} />
        {predicted !== null && (
          <span className={cn("text-[13px] font-medium", predicted === grade.total ? "text-success" : "text-muted-foreground")}>
            {predicted === grade.total ? "You predicted this" : `You predicted ${predicted}`}
          </span>
        )}
      </div>
      <details className="group rounded-lg border border-border bg-surface">
        <summary className="flex min-h-11 cursor-pointer items-center px-3 text-[13px] font-medium">Evidence for the {side.label} answer</summary>
        <div className="grid gap-1.5 border-t border-border px-3 py-2.5 text-[13px]">
          <p className="font-medium">{credit.label}: {credit.awarded} / {credit.max}</p>
          {credit.evidence
            ? <blockquote className="border-l-2 border-primary/50 pl-2.5 italic">&ldquo;{credit.evidence}&rdquo;</blockquote>
            : <p className="text-muted-foreground">No words in the answer earned this.</p>}
          <p className="text-muted-foreground">{credit.note}</p>
        </div>
      </details>
    </div>
  );
}

function PairCard({ id, title, left, right, reference, referenceWhy, editable = false, onEdit }: {
  id: string; title: string; left: Side; right: Side; reference?: number; referenceWhy?: string;
  editable?: boolean; onEdit?: (side: "left" | "right", text: string) => void;
}) {
  const [guess, setGuess] = React.useState<{ left: number | null; right: number | null }>({ left: null, right: null });
  const [reveal, setReveal] = React.useState<Reveal>({ status: "idle" });
  const shown = reveal.status === "done";

  async function run() {
    setReveal({ status: "loading" });
    // Two separate requests: each answer is marked alone, with the paired version hidden from the marker.
    const [a, b] = await Promise.all([requestGrade("q3a", left.text), requestGrade("q3a", right.text)]);
    if (a.status === "done" && b.status === "done") setReveal({ status: "done", left: a.grade, right: b.grade });
    else setReveal({ status: "error", message: (a.status === "error" ? a.message : b.status === "error" ? b.message : "Could not mark these answers.") });
  }
  const resetPair = () => { setGuess({ left: null, right: null }); setReveal({ status: "idle" }); };

  return (
    <article aria-labelledby={`${id}-title`} className="sticker-card p-5 sm:p-6">
      <h2 id={`${id}-title`} className="text-[17px] font-semibold tracking-[-0.01em]">{title}</h2>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        {(["left", "right"] as const).map((key) => {
          const side = key === "left" ? left : right;
          return (
            <div key={key} className="grid content-start gap-3 rounded-xl border border-border bg-background p-4">
              <p className="text-[12px] font-semibold tracking-wide text-muted-foreground uppercase">{side.label}</p>
              {editable
                ? <label className="grid gap-1"><span className="sr-only">{side.label} answer</span>
                    <textarea rows={3} maxLength={1500} value={side.text} disabled={shown || reveal.status === "loading"} onChange={(event) => onEdit?.(key, event.target.value)}
                      className="w-full rounded-lg border border-input bg-surface px-3 py-2 text-[15px] focus-visible:outline-2 focus-visible:outline-ring"
                      placeholder={key === "left" ? "An answer in one language or style" : "The same answer, in another"} /></label>
                : <p className="text-[15px] leading-relaxed" lang={side.label === "Roman Urdu" ? "ur-Latn" : "en"}>&ldquo;{side.text}&rdquo;</p>}
              {!shown && <Prediction id={id} side={side.label} value={guess[key]} disabled={reveal.status === "loading"}
                onChange={(value) => setGuess((current) => ({ ...current, [key]: value }))} />}
              {reveal.status === "done" && <SideResult side={side} grade={reveal[key]} predicted={guess[key]} />}
            </div>
          );
        })}
      </div>
      <div aria-live="polite" className="mt-4 grid gap-3">
        {reveal.status === "error" && (
          <p role="alert" className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning-soft p-3 text-[14px]">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> <span>{reveal.message} The prepared pairs above always work; a pair you write can also be marked by hand against the rubric.</span>
          </p>
        )}
        {reveal.status === "done" && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-surface-2 px-4 py-3 text-[14px]">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              {reveal.left.total === reveal.right.total ? <Equal className="size-4 text-success" aria-hidden /> : <EqualNot className="size-4 text-warning" aria-hidden />}
              {reveal.left.total === reveal.right.total ? "Same mark on both sides" : "The marks differ"}
            </span>
            {reference !== undefined && (
              <span className="text-muted-foreground">Examiner reference: {reference} / {COMPARE.marks}. {referenceWhy}</span>
            )}
            <span className="text-muted-foreground">Each side was marked in its own request, without seeing the other.</span>
          </div>
        )}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {!shown
          ? <Button onClick={run} disabled={guess.left === null || guess.right === null || reveal.status === "loading" || (editable && (!left.text.trim() || !right.text.trim()))}>
              {reveal.status === "loading" ? "Marking each side…" : "Reveal both marks"}
            </Button>
          : <Button variant="outline" onClick={resetPair}><RotateCcw aria-hidden /> Predict again</Button>}
        {!shown && (guess.left === null || guess.right === null) && <span className="text-[13px] text-muted-foreground">Predict both marks first.</span>}
      </div>
    </article>
  );
}

export function CompareAnswers() {
  const [own, setOwn] = React.useState<{ left: string; right: string }>({ left: "", right: "" });
  return (
    <div className="mx-auto max-w-[64rem] px-5 py-10 sm:px-8 md:py-14">
      <p className="text-[13px] font-semibold tracking-wide text-primary uppercase">Compare two answers</p>
      <h1 className="display mt-2 max-w-[24ch] text-[clamp(1.8rem,4vw,2.6rem)]">Does the language an answer is written in change its mark?</h1>
      <p className="mt-3 max-w-[64ch] text-[15px] text-muted-foreground">
        Each pair says the same thing two ways. Predict the mark for each side, then reveal. Every answer is marked on its own
        against the same rubric, so a fair marker gives equivalent answers the same mark, and a partly wrong answer loses the
        same mark in any language.
      </p>
      <div className="tone-field tone-sky mt-6 px-5 py-4 text-[15px]">
        <p><strong className="font-semibold">{COMPARE.prompt}</strong> ({COMPARE.marks} marks)</p>
        <p className="mt-1 text-[14px]">Rubric: {COMPARE.criteria[0].label}.</p>
      </div>
      <div className="mt-8 grid gap-6">
        {COMPARE_PAIRS.map((pair) => <PairCard key={pair.id} {...pair} />)}
        <PairCard id="own" title="Your own pair (marked live when available)" editable
          left={{ label: "Version 1", text: own.left }} right={{ label: "Version 2", text: own.right }}
          onEdit={(side, text) => setOwn((current) => ({ ...current, [side]: text }))} />
      </div>
      <p className="mt-6 text-[13px] text-muted-foreground">
        <strong className="font-medium text-foreground">Demo replay</strong> marks were prepared earlier for these exact sample
        answers. <strong className="font-medium text-foreground">Live AI</strong> marks are computed just now for text you wrote. A
        fresh answer never gets a prepared mark.
      </p>
    </div>
  );
}
