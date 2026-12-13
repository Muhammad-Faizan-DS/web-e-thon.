import { cn } from "@/lib/utils";

export type Severity = "info" | "review" | "priority";

const SEVERITY: Record<Severity, { label: string; tone: string }> = {
  info: { label: "Info", tone: "tone-sky" },
  review: { label: "Review", tone: "tone-sun" },
  priority: { label: "Priority review", tone: "tone-coral" },
};

/** Status is a pill in its tone with a dot and a word, so colour is never the only signal. */
export function SeverityMark({ level, className }: { level: Severity; className?: string }) {
  const s = SEVERITY[level];
  return (
    <span className={cn("inline-flex items-center gap-2 rounded-full bg-[var(--tone-soft)] px-2.5 py-0.5 font-display text-[13px] font-semibold tracking-[-0.005em] text-[var(--tone-ink)]", s.tone, className)}>
      <span aria-hidden className="size-2.5 rounded-full bg-[var(--tone)]" />
      {s.label}
    </span>
  );
}
