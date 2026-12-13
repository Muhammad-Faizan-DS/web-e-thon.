import { FileText, FlaskConical, Gauge, NotebookPen, QrCode, Settings2, Upload, Wifi } from "lucide-react";

const FEATURES = [
  [Wifi, "Network-aware saving", "Online, offline or server unreachable, and exactly what is saved, always on screen."],
  [FileText, "PDF reports", "Candidate result and exam summary PDFs, generated from stored data and access-checked."],
  [FlaskConical, "Sandbox preview", "Take your own exam as a candidate. Sandbox attempts never count toward anything."],
  [Upload, "Bulk import", "CSV or JSON for questions and candidates: dry run, row-level errors, then all or nothing."],
  [Gauge, "Question analytics", "Correct and skip rates, common wrong answers, discrimination and a check-the-key flag."],
  [QrCode, "Verifiable results", "A random code and QR on every result, checkable by anyone with masked details only."],
  [Settings2, "Workspace preferences", "Text size, layout, navigator position, theme and reduced motion, saved to the account."],
  [NotebookPen, "Scratchpad", "Per-attempt notes that survive a refresh and are never graded."],
] as const;

/** The eight secondary features as sticker tiles, each with its pictogram on a mint chip like the journey's stops. */
export function Features() {
  return (
    <ul className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {FEATURES.map(([Icon, title, body]) => (
        <li key={title} className="sticker-card flex flex-col gap-4 p-5 shadow-[var(--pop-shadow-sm)]">
          <span aria-hidden className="tone-mint grid size-11 place-items-center rounded-full border-2 border-[color-mix(in_oklab,var(--tone)_60%,transparent)] bg-[var(--tone-soft)] text-[var(--tone-ink)]">
            <Icon className="size-5" />
          </span>
          <div>
            <h3 className="font-display text-[17px] leading-tight font-semibold tracking-[-0.01em]">{title}</h3>
            <p className="mt-1.5 text-[14px] leading-[1.6] text-muted-foreground">{body}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}
