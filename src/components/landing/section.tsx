import { cn } from "@/lib/utils";

export const WRAP = "mx-auto max-w-[76rem] px-5 sm:px-8";

/** A secondary button in the sticker style of the hero's Sign in: it lifts on hover and presses flat. */
export const STICKER_BUTTON = "sticker-chip inline-flex min-h-11 items-center justify-center rounded-xl bg-surface px-4 text-[14px] font-semibold transition-[transform,box-shadow,background-color] duration-150 ease-out hover:-translate-x-px hover:-translate-y-px hover:shadow-[var(--pop-shadow)] active:translate-x-px active:translate-y-px active:shadow-none disabled:pointer-events-none disabled:opacity-45";

export function SectionTitle({ id, children, className }: { id: string; children: React.ReactNode; className?: string }) {
  return (
    <h2 id={id} className={cn("display max-w-[20ch] text-[clamp(2rem,4vw,3.25rem)] font-semibold text-balance", className)}>
      {children}
    </h2>
  );
}

export function Lede({ children, className }: { children: React.ReactNode; className?: string }) {
  return <p className={cn("mt-5 max-w-[58ch] text-[17px] leading-[1.7] text-muted-foreground", className)}>{children}</p>;
}

/** A small sticker label above a heading, in the tone of the section ("tone-mint" by default). */
export function Eyebrow({ children, tone = "tone-mint", className }: { children: React.ReactNode; tone?: string; className?: string }) {
  return (
    <p className={cn("sticker-chip inline-flex items-center rounded-full bg-[var(--tone-soft)] px-3.5 py-1 text-[12px] font-semibold tracking-[0.08em] text-[var(--tone-ink)] uppercase", tone, className)}>
      {children}
    </p>
  );
}

/**
 * Three short facts on a colour field, numbered like the journey's stops (01, 02, 03), each on its own white
 * sticker card. Replaces a checkmark list.
 */
export function Points({ items, tone = "tone-mint", className }: { items: string[]; tone?: string; className?: string }) {
  return (
    <ol className={cn("tone-field grid gap-3 p-4 sm:p-5", tone, className)}>
      {items.map((item, i) => (
        <li key={item} className="sticker-chip flex items-center gap-4 rounded-2xl bg-surface px-4 py-3.5">
          <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--tone)] font-mono text-[13px] font-semibold text-[#14161a]">
            {String(i + 1).padStart(2, "0")}
          </span>
          <span className="font-display text-[16px] font-semibold tracking-[-0.01em]">{item}</span>
        </li>
      ))}
    </ol>
  );
}
