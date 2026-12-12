import { cn } from "@/lib/utils";

export type Severity = "info" | "review" | "priority";

const SEVERITY: Record<Severity, { label: string; dot: string }> = {
  info: { label: "Info", dot: "bg-muted-foreground/60" },
  review: { label: "Review", dot: "bg-warning-dot" },
  priority: { label: "Priority review", dot: "bg-danger" },
};

/** Status is a dot plus a word; the word stays ink. */
export function SeverityMark({ level, className }: { level: Severity; className?: string }) {
  const s = SEVERITY[level];
  return (
    <span className={cn("inline-flex items-center gap-2 font-display text-[13px] font-semibold tracking-[-0.005em]", className)}>
      <span aria-hidden className={cn("size-2.5 rounded-full ring-2 ring-black/5", s.dot)} />
      {s.label}
    </span>
  );
}
