import Link from "next/link";
import { SiteNav } from "@/components/landing/nav";
import { WRAP } from "@/components/landing/section";

/** A plain reading page for the footer's Privacy and Terms links. */
export function LegalPage({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  return (
    <div className="min-h-svh bg-background text-foreground">
      <SiteNav />
      <main id="main" className={`${WRAP} pt-32 pb-24`}>
        <article className="mx-auto max-w-[66ch] text-[16px] leading-[1.7] text-muted-foreground [&_h2]:mt-10 [&_h2]:text-[1.25rem] [&_h2]:font-semibold [&_h2]:tracking-[-0.015em] [&_h2]:text-foreground [&_li]:mt-2 [&_p]:mt-4 [&_strong]:text-foreground [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-5">
          <h1 className="display text-[clamp(2rem,4vw,3rem)] text-foreground">{title}</h1>
          <p className="tabular-nums">Last updated {updated}</p>
          {children}
          <p className="mt-12 border-t border-border pt-6"><Link href="/" className="font-medium text-foreground underline underline-offset-4">Back to Fairmark</Link></p>
        </article>
      </main>
    </div>
  );
}
