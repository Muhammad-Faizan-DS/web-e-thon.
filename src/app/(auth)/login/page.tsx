import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { currentUser, roleHome } from "@/components/dashboard/guard";
import { sparkle, Squiggle, TrophySticker } from "@/components/fun/stickers";
import { LoginForm } from "./login-form";
import { Logo } from "@/components/common/brand";
import { ThemeToggle } from "@/components/common/theme-toggle";
import { demoMode } from "@/lib/demo";
import { safeNext } from "@/lib/safe-next";

export const metadata: Metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

const PROMISES = [
  ["Time is kept by the server.", "Refreshing, reconnecting or changing your clock never moves your deadline."],
  ["Every answer is accounted for.", "During an outage your work stays on your device and syncs when you're back."],
  ["Observations are explained, not judged.", "A person reviews them. Nothing changes marks automatically."],
];

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await currentUser();
  if (user) {
    // Already signed in (e.g. a second tab): go where the link was heading, or home.
    const next = (await searchParams).next;
    redirect(safeNext(typeof next === "string" ? next : null) ?? roleHome(user.role));
  }
  // DEMO_PASSWORD (optional) lets the shortcuts fill the password too; leave it unset for a real institution.
  const showDemo = demoMode();
  const demoPassword = showDemo ? process.env.DEMO_PASSWORD || undefined : undefined;
  return (
    <main className="grid min-h-dvh lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <section className="relative isolate hidden flex-col justify-between overflow-hidden bg-[var(--hero-bg)] px-12 py-10 text-[var(--hero-fg)] lg:flex">
        {/* joy palette colour fields and a sticker, same language as the dashboards */}
        <svg aria-hidden viewBox="0 0 400 600" preserveAspectRatio="xMaxYMid slice" className="pointer-events-none absolute inset-0 -z-10 h-full w-full">
          <circle cx="380" cy="80" r="120" fill="var(--sun)" opacity="0.9" />
          <circle cx="420" cy="560" r="130" fill="var(--pink)" opacity="0.8" />
          <circle cx="40" cy="600" r="70" fill="var(--sky)" opacity="0.85" />
          <path d={sparkle(250, 180, 14)} fill="#fff" />
          <path d={sparkle(320, 420, 9)} fill="#fff" opacity="0.8" />
        </svg>
        <Link href="/" className="w-fit rounded-xl border-2 border-[#14161a] bg-white px-3 py-1.5 text-[#14161a] shadow-[3px_3px_0_0_#14161a]" aria-label="Fairmark home">
          <Logo className="text-[17px]" />
        </Link>
        <div className="max-w-lg">
          <TrophySticker className="mb-6 size-24 -rotate-6 drop-shadow-[0_10px_18px_rgb(0_0_0/0.25)]" />
          <h1 className="display text-[36px] leading-[1.1]">
            Exams candidates can trust, and evidence examiners can actually read.
          </h1>
          <Squiggle className="mt-3 h-4 w-32" color="var(--sun)" />
          <ul className="mt-8 grid gap-3">
            {PROMISES.map(([t, d], i) => (
              <li key={t} className="grid grid-cols-[2rem_1fr] gap-3 rounded-2xl bg-white/10 p-3.5 backdrop-blur-sm">
                <span aria-hidden className={`grid size-8 place-items-center rounded-lg border-2 border-[#14161a] text-[#14161a] ${["bg-sun", "bg-sky", "bg-pink"][i % 3]}`}>
                  <svg viewBox="0 0 20 20" className="size-4">
                    <path d="m4.5 10.5 3.4 3.4 7.6-8" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
                <div>
                  <p className="text-sm font-semibold">{t}</p>
                  <p className="mt-0.5 text-sm text-[color-mix(in_oklab,var(--hero-fg)_80%,transparent)]">{d}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-[color-mix(in_oklab,var(--hero-fg)_70%,transparent)]">Technoverse 5.0 · Web-e-Thon · COMSATS Lahore</p>
      </section>
      <section className="relative flex flex-col justify-center px-4 py-12 sm:px-10">
        <ThemeToggle className="absolute top-4 right-4" />
        <div className="mx-auto w-full max-w-[22rem]">
          <Logo className="mb-10 lg:hidden" />
          <h2 className="text-[28px] font-semibold tracking-[-0.025em]">Sign in</h2>
          <p className="mt-1.5 text-sm text-muted-foreground">Use the account your institution gave you.</p>
          <Suspense>
            <LoginForm showDemo={showDemo} demoPassword={demoPassword} />
          </Suspense>
        </div>
      </section>
    </main>
  );
}
