import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";

/** Same switch as the sign-in page's demo list: always in development, or SHOW_DEMO_ACCOUNTS=1 on a deployment (read on the server). */
export const SHOW_DEMO = process.env.NODE_ENV !== "production" || process.env.SHOW_DEMO_ACCOUNTS === "1";

const ROLES = [
  { as: "candidate", label: "Candidate" },
  { as: "examiner", label: "Examiner" },
  { as: "admin", label: "Admin" },
] as const;

/** The primary action (the one emerald button on screen) plus quiet one-click demo roles when demo hints are on. */
export function HeroActions({ className, where = "top" }: { className?: string; where?: "top" | "bottom" }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-6 gap-y-4", className)}>
      <Link
        href="/login"
        className="group inline-flex h-12 items-center gap-2 rounded-xl border-2 border-[var(--sticker-line)] bg-brand px-6 text-[15px] font-semibold text-brand-foreground shadow-[var(--pop-shadow-sm)] transition-[background-color,transform,box-shadow] duration-150 ease-out hover:-translate-x-px hover:-translate-y-px hover:bg-brand-hover hover:shadow-[var(--pop-shadow)] active:translate-x-px active:translate-y-px active:shadow-none"
      >
        Sign in
        <ArrowRight className="size-4 transition-transform duration-150 ease-out group-hover:translate-x-0.5" aria-hidden />
      </Link>
      {SHOW_DEMO && (
        <nav aria-label={where === "top" ? "Try a demo account" : "Try a demo account (end of page)"} className="flex flex-wrap items-center gap-1.5 text-[14px] text-muted-foreground">
          <span className="mr-1">Try it as</span>
          {ROLES.map((r) => (
            <Link
              key={r.as}
              href={`/login?as=${r.as}`}
              className="inline-flex min-h-11 items-center rounded-md px-3 font-medium text-foreground underline decoration-border-strong underline-offset-4 transition-colors hover:decoration-foreground duration-150 hover:bg-surface-2"
            >
              {r.label}
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}
