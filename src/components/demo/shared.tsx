"use client";
import * as React from "react";
import Link from "next/link";
import { Logo } from "@/components/common/brand";
import { ThemeToggle } from "@/components/common/theme-toggle";
import { sourceLabel, type DemoGrade, type DemoItem, type DemoSource } from "@/lib/demo-exam";
import { cn } from "@/lib/utils";

/** Header for the public demo pages: no section links (they belong to the homepage), a way back, and the two demos. */
export function DemoHeader({ current }: { current: "tour" | "compare" }) {
  return (
    <header className="border-b border-border bg-background">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:rounded-md focus:bg-foreground focus:px-3 focus:py-2 focus:text-background">
        Skip to content
      </a>
      <div className="mx-auto flex h-16 max-w-[76rem] items-center gap-4 px-5 sm:px-8">
        <Link href="/" aria-label="Fairmark home" className="shrink-0 rounded-md"><Logo className="text-[17px]" /></Link>
        <nav aria-label="Demo" className="flex items-center gap-1 text-[13px] font-medium sm:ml-2">
          {([["tour", "/demo", "3-minute demo", "Demo"], ["compare", "/demo/compare", "Compare two answers", "Compare"]] as const).map(([id, href, label, short]) => (
            <Link key={id} href={href} aria-current={current === id ? "page" : undefined}
              className={cn("inline-flex min-h-11 items-center whitespace-nowrap rounded-md px-3 transition-colors duration-150",
                current === id ? "bg-surface-2 text-foreground" : "text-muted-foreground hover:text-foreground")}>
              <span className="hidden sm:inline">{label}</span><span className="sm:hidden">{short}</span>
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <Link href="/login" className="hidden min-h-11 items-center rounded-md px-3 text-[13px] font-medium text-muted-foreground hover:text-foreground sm:inline-flex">Sign in</Link>
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}

const SOURCE_TONE: Record<DemoSource, string> = {
  live_ai: "border-sky/50 bg-sky-soft text-sky-ink",
  demo_replay: "border-sun/60 bg-sun-soft text-sun-ink",
  auto: "border-mint/60 bg-mint-soft text-mint-ink",
};
const SOURCE_HINT: Record<DemoSource, string> = {
  live_ai: "Computed just now for this exact answer.",
  demo_replay: "Prepared earlier for this known sample answer.",
  auto: "Marked by the answer key, no AI involved.",
};

/** Where a result came from, always visible next to it. */
export function SourceBadge({ source, model }: { source: DemoSource; model?: string }) {
  return (
    <span title={SOURCE_HINT[source] + (model ? ` Model: ${model}.` : "")}
      className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[12px] font-semibold", SOURCE_TONE[source])}>
      {sourceLabel[source]}
      <span className="sr-only">: {SOURCE_HINT[source]}</span>
    </span>
  );
}

/** Criterion-level credit: each mark next to the words that earned it. */
export function CreditList({ grade, compact = false }: { grade: DemoGrade; compact?: boolean }) {
  return (
    <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
      {grade.criteria.map((criterion) => (
        <li key={criterion.key} className={cn("grid gap-1", compact ? "px-3 py-2.5" : "px-4 py-3")}>
          <div className="flex items-start justify-between gap-3">
            <span className="text-[14px] font-medium">{criterion.label}</span>
            <span className={cn("shrink-0 rounded-md px-2 py-0.5 text-[13px] font-semibold tabular-nums",
              criterion.awarded === criterion.max ? "bg-success-soft text-success" : criterion.awarded > 0 ? "bg-warning-soft text-warning" : "bg-surface-2 text-muted-foreground")}>
              {criterion.awarded} / {criterion.max}
            </span>
          </div>
          {criterion.evidence
            ? <blockquote className="border-l-2 border-primary/50 pl-2.5 text-[13px] text-foreground/90 italic">&ldquo;{criterion.evidence}&rdquo;</blockquote>
            : <p className="text-[13px] text-muted-foreground">No words in the answer earned this.</p>}
          <p className="text-[13px] text-muted-foreground">{criterion.note}</p>
        </li>
      ))}
    </ul>
  );
}

export type GradeState = { status: "idle" } | { status: "loading" } | { status: "done"; grade: DemoGrade }
  | { status: "error"; code: string; message: string };

/** Sends one answer to the public grading endpoint. */
export async function requestGrade(item: DemoItem, answer: string): Promise<GradeState> {
  try {
    const response = await fetch("/api/demo/grade", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ item, answer }) });
    const payload = await response.json().catch(() => null) as { data?: DemoGrade; error?: { code: string; message: string } } | null;
    if (response.ok && payload?.data) return { status: "done", grade: payload.data };
    return { status: "error", code: payload?.error?.code ?? "INTERNAL_ERROR", message: payload?.error?.message ?? "The demo could not mark this answer." };
  } catch {
    return { status: "error", code: "OFFLINE", message: "Could not reach the server. Check the connection and try again." };
  }
}

export function Score({ total, max, className }: { total: number; max: number; className?: string }) {
  return <span className={cn("display text-[28px] tabular-nums", className)}>{total}<span className="text-[18px] text-muted-foreground"> / {max}</span></span>;
}
