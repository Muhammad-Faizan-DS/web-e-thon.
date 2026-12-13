"use client";
import * as React from "react";
import { Radio, Search } from "lucide-react";
import { AnswerStrip } from "@/components/ui/answer-strip";
import { cn } from "@/lib/utils";

type Tone = "live" | "done" | "locked" | "offline" | "priority";
interface Row { name: string; id: string; answered: number; kept?: number; tone: Tone; note: (t: number) => string }

const TOTAL = 10;
const ROWS: Row[] = [
  { name: "Ali Raza", id: "FA23-014", answered: 7, tone: "live", note: (t) => `Saved ${(t % 9) + 1} s ago` },
  { name: "Bilal Ahmed", id: "FA23-031", answered: 4, tone: "priority", note: () => "Away 45 s, then a paste" },
  { name: "Hina Malik", id: "FA23-022", answered: 3, kept: 3, tone: "offline", note: () => "3 answers kept on device" },
  { name: "Sara Khan", id: "FA23-019", answered: 10, tone: "done", note: () => "Submitted · receipt FM-2Q8K" },
  { name: "Omar Farooq", id: "FA23-027", answered: 5, tone: "locked", note: () => "Unlock request waiting" },
  { name: "Zara Shah", id: "FA23-040", answered: 8, tone: "live", note: (t) => `Saved ${((t + 4) % 7) + 1} s ago` },
];

const TONE: Record<Tone, { label: string; dot: string }> = {
  live: { label: "In progress", dot: "bg-success" },
  done: { label: "Submitted", dot: "bg-info" },
  locked: { label: "Locked", dot: "bg-warning-dot" },
  offline: { label: "Offline", dot: "bg-muted-foreground" },
  priority: { label: "Priority review", dot: "bg-danger" },
};

const STATS = [
  ["Live", "21"],
  ["Needs review", "2"],
  ["Offline", "1"],
  ["Submitted", "3"],
  ["Not started", "1"],
] as const;

/** Inner wells: the paper tone with a hairline, as in the signed-in app. */
const CELL = "bg-surface-2 ring-1 ring-inset ring-border";
const BTN = "rounded-lg px-3 py-1 text-[11px] font-semibold";
/** The stat tiles are colour fields, as on the app's dashboards: what needs attention stands out in its tone. */
const STAT_TONE = ["tone-mint", "tone-coral", "tone-sky", "", ""];

/**
 * A coded, non-interactive picture of the live monitor with sample data, on a sticker card like the
 * rest of the page. Screen readers get the one-line summary; the frame itself is decorative.
 */
export function ProductFrame({ className }: { className?: string }) {
  const [t, setT] = React.useState(0);
  React.useEffect(() => {
    const id = window.setInterval(() => setT((x) => x + 1), 1000);
    return () => window.clearInterval(id);
  }, []);
  const climb = Math.floor(t / 12) % 3;

  return (
    <figure className={cn("relative", className)}>
      <figcaption className="sr-only">
        Sample of Fairmark&apos;s live monitor: 21 candidates in progress, 2 incidents to review, 1 candidate offline with answers kept on their device, 3 submitted.
      </figcaption>
      <div
        aria-hidden
        className="sticker-card relative animate-[rise-far_1s_0.35s_cubic-bezier(0.22,1,0.36,1)_both] overflow-hidden text-foreground select-none"
      >
        {/* top bar */}
        <div className="flex items-center gap-3 border-b border-border bg-surface-2 px-4 py-3 sm:px-5">
          <span className="flex gap-1.5">
            <span className="size-2.5 rounded-full bg-[var(--coral)]" />
            <span className="size-2.5 rounded-full bg-[var(--sun)]" />
            <span className="size-2.5 rounded-full bg-[var(--mint)]" />
          </span>
          <p className="ml-2 truncate text-[13px] font-semibold">Data Science Fundamentals · DSF-101</p>
          <span className={cn("ml-auto hidden items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] text-muted-foreground sm:inline-flex", CELL)}>
            <Radio className="size-3.5 text-success" /> Live · updated {(t % 15) + 1} s ago
          </span>
        </div>

        <div className="grid lg:grid-cols-[minmax(0,1fr)_19rem]">
          <div className="min-w-0 p-4 sm:p-5">
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {STATS.map(([k, v], i) => (
                <div key={k} className={cn("rounded-xl px-3 py-2.5", STAT_TONE[i] ? cn(STAT_TONE[i], "bg-[var(--tone-soft)]") : CELL, i > 2 && "hidden sm:block")}>
                  <p className={cn("flex items-center gap-1.5 text-[11px]", STAT_TONE[i] ? "font-medium text-[var(--tone-ink)]" : "text-muted-foreground")}>{i === 1 && <span className="size-1.5 rounded-full bg-[var(--coral)]" />}{k}</p>
                  <p className="text-[20px] font-semibold tabular-nums">{v}</p>
                </div>
              ))}
            </div>
            <div className={cn("mt-3 flex items-center gap-2 rounded-lg px-3 py-2 text-[12px] text-muted-foreground", CELL)}>
              <Search className="size-3.5" /> Search by name or student ID
            </div>
            <ul className="mt-2 divide-y divide-border">
              {ROWS.map((r) => {
                const tone = TONE[r.tone];
                const answered = r.tone === "live" ? Math.min(TOTAL - 1, r.answered + climb) : r.answered;
                const shown = answered + (r.kept ?? 0);
                return (
                  <li key={r.id} className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] items-center gap-3 py-2.5 sm:grid-cols-[minmax(0,1.1fr)_9.5rem_minmax(0,1.3fr)] sm:gap-5">
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium">{r.name}</p>
                      <p className="font-mono text-[11px] text-muted-foreground">{r.id}</p>
                    </div>
                    <div className="hidden sm:block">
                      <AnswerStrip
                        total={TOTAL}
                        answered={answered}
                        kept={r.kept}
                        current={r.tone === "live" || r.tone === "priority" ? answered : undefined}
                        state={r.tone === "done" ? "done" : r.tone === "locked" ? "locked" : "live"}
                        label={`${r.name}: ${shown} of ${TOTAL} answered`}
                      />
                      <p className="mt-1.5 text-[11px] text-muted-foreground tabular-nums">
                        {shown} of {TOTAL}{r.kept ? <span className="font-medium text-foreground"> · {r.kept} waiting</span> : null}
                      </p>
                    </div>
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 text-[12px] font-medium">
                        <span className={cn("size-2 shrink-0 rounded-full", tone.dot)} />
                        {tone.label}
                      </p>
                      <p className="truncate text-[11px] text-muted-foreground">{r.note(t)}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="hidden border-l border-border p-5 lg:block">
            <p className="text-[12px] font-semibold text-muted-foreground">Needs your attention</p>
            <div className="tone-field tone-coral mt-3 rounded-2xl p-3.5">
              <p className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--tone-ink)]"><span className="size-2 rounded-full bg-[var(--tone)]" /> Priority review · Bilal Ahmed</p>
              <p className="mt-2 text-[12px] leading-[1.55]">
                The exam page was hidden for 45 s. Two seconds after returning to Question 3, a 348-character paste was blocked. What happened while the page was hidden is unknown.
              </p>
              <div className="mt-3 flex gap-2">
                <span className={cn(BTN, "sticker-chip bg-surface shadow-none")}>Dismiss</span>
                <span className={cn(BTN, "sticker-chip bg-[var(--mint)] text-[#14161a]")}>Follow up</span>
              </div>
            </div>
            <div className="tone-field tone-sun mt-3 rounded-2xl p-3.5">
              <p className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--tone-ink)]"><span className="size-2 rounded-full bg-[var(--tone)]" /> Unlock request · Omar Farooq</p>
              <p className="mt-2 text-[12px] leading-[1.55] text-muted-foreground">Opened on a 4th device after his laptop shut down. Clock kept running.</p>
              <div className="mt-3 flex gap-2">
                <span className={cn(BTN, "sticker-chip bg-surface shadow-none")}>Review</span>
              </div>
            </div>
            <p className="mt-5 text-[11px] text-muted-foreground">Sample data</p>
          </div>
        </div>
      </div>
    </figure>
  );
}
