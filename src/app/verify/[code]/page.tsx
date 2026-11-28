import Link from "next/link";
import { CircleCheck, CircleX } from "lucide-react";
import { Logo } from "@/components/common/brand";
import { ThemeToggle } from "@/components/common/theme-toggle";
import { verifyCode } from "@/lib/contracts/operations";
import { verifyReport } from "@/server/reports";

export const dynamic = "force-dynamic";
export const metadata = { title: "Verify a result" };

/** Public QR target printed on every result PDF. Keep this URL stable. */
export default async function Verification({ params }: { params: Promise<{ code: string }> }) {
  const code = verifyCode.safeParse((await params).code);
  const result = code.success ? await verifyReport(code.data) : { valid: false as const };
  return <main className="relative grid min-h-dvh place-items-center px-4 py-16">
    <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(50%_40%_at_50%_0%,color-mix(in_oklab,var(--primary)_14%,transparent),transparent_70%)]" />
    <ThemeToggle className="absolute top-4 right-4" />
    <div className="relative w-full max-w-lg">
      <Link href="/" aria-label="Fairmark home" className="mb-8 inline-block rounded-md"><Logo className="text-[17px]" /></Link>
      <section className="overflow-hidden rounded-2xl border bg-surface">
        <div className="flex items-start gap-3 border-b px-6 py-5">
          {result.valid ? <CircleCheck className="mt-0.5 size-6 shrink-0 text-primary" aria-hidden /> : <CircleX className="mt-0.5 size-6 shrink-0 text-danger" aria-hidden />}
          <div>
            <h1 className="text-xl font-semibold tracking-[-0.02em]">{result.valid ? "Verified result" : "This report could not be verified"}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {result.valid ? "These details match the result Fairmark issued." : "The code is wrong, was changed, or the result was withdrawn."}</p>
          </div>
        </div>
        {result.valid && <dl className="divide-y text-sm">
          {([["Candidate", result.name], ["Exam", result.exam], ["Score", `${result.score} / ${result.totalMarks}`], ["Submitted", result.date]] as const).map(([label, value]) =>
            <div key={label} className="grid grid-cols-[8rem_1fr] gap-4 px-6 py-3.5"><dt className="text-muted-foreground">{label}</dt><dd className="font-medium">{value}</dd></div>)}
        </dl>}
      </section>
    </div>
  </main>;
}
