import Link from "next/link";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { ArrowRight, type LucideIcon } from "lucide-react";
import { Logo } from "@/components/common/brand";
import { ThemeToggle } from "@/components/common/theme-toggle";
import { Greeting } from "@/components/fun/greeting";
import { stickers, sparkle, Squiggle, type StickerName } from "@/components/fun/stickers";
import { SignOutButton } from "./sign-out";
import { roleHome, roleLabel, type SignedInUser } from "./guard";
import { NAV_COOKIE } from "./nav-cookie";
import { NotificationBell } from "./notification-bell";
import { SideNav } from "./side-nav";

export type Tone = "mint" | "sun" | "coral" | "sky" | "pink" | "lilac";
const TONES: Tone[] = ["mint", "sun", "sky", "coral", "pink", "lilac"];

const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((word) => word[0]).slice(0, 2).join("").toUpperCase();

/** Signed-in frame for every role: frosted app bar, a collapsible colourful side rail and the page body. */
export async function DashboardShell({ user, children }: { user: SignedInUser; children: ReactNode }) {
  const collapsed = (await cookies()).get(NAV_COOKIE)?.value === "collapsed";
  return <div className="min-h-dvh">
    <a href="#workspace" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-surface focus:px-3 focus:py-2">
      Skip to content</a>
    <header className="app-bar sticky top-0 z-30 border-b bg-background/80 backdrop-blur-xl backdrop-saturate-150 print:static">
      <div className="mx-auto flex h-16 max-w-[1360px] items-center gap-4 px-4 sm:px-6">
        <Link href={roleHome(user.role)} aria-label="Fairmark dashboard" className="rounded-md"><Logo className="text-[17px]" /></Link>
        <span className={`role-chip tone-${user.role === "admin" ? "lilac" : user.role === "examiner" ? "coral" : "sky"} hidden sm:inline-flex`}>
          {roleLabel[user.role]}</span>
        <div className="ml-auto flex items-center gap-2">
          <NotificationBell />
          <div className="hidden text-right leading-tight md:block">
            <p className="text-[13px] font-semibold">{user.name}</p>
            <p className="text-xs text-muted-foreground">{roleLabel[user.role]}</p>
          </div>
          <span aria-hidden className="avatar-chip">{initials(user.name)}</span>
          <ThemeToggle className="size-9" />
          <SignOutButton />
        </div>
      </div>
    </header>
    <div className="app-frame mx-auto max-w-[1360px] px-4 sm:px-6" data-nav={collapsed ? "collapsed" : "open"}>
      <SideNav role={user.role} collapsed={collapsed} />
      <main id="workspace" className="workspace">{children}</main>
    </div>
  </div>;
}

/** Role dashboard hero: a broad colour field, an oversized greeting, one summary line and the role's sticker. */
export function DashboardHero({ name, line, sticker, action, eyebrow }: {
  name: string; line: ReactNode; sticker: StickerName; action?: ReactNode; eyebrow?: string;
}) {
  const Sticker = stickers[sticker];
  const first = name.split(/\s+/)[0] || name;
  return <section className="dash-hero">
    <svg className="dash-hero-deco" viewBox="0 0 400 220" aria-hidden="true" preserveAspectRatio="xMaxYMid slice">
      <circle cx="330" cy="40" r="90" fill="var(--sun)" opacity="0.9" />
      <circle cx="390" cy="200" r="70" fill="var(--pink)" opacity="0.85" />
      <circle cx="230" cy="210" r="34" fill="var(--sky)" opacity="0.9" />
      <path d={sparkle(208, 40, 12)} fill="#fff" />
      <path d={sparkle(250, 120, 7)} fill="#fff" opacity="0.8" />
    </svg>
    <div className="dash-hero-copy">
      <p className="dash-hero-eyebrow">{eyebrow ?? <Greeting />}</p>
      <h1>Hi, {first}!</h1>
      <Squiggle className="dash-hero-squiggle" color="var(--sun)" />
      <p className="dash-hero-line">{line}</p>
      {action && <div className="dash-hero-action">{action}</div>}
    </div>
    <Sticker className="dash-hero-sticker" />
  </section>;
}

export type StatItem = { label: string; value: number | string; hint?: string; icon?: LucideIcon; tone?: Tone };

/** Bento stat tiles: each one its own colour field, a chunky number and an icon chip. */
export function StatGrid({ items }: { items: StatItem[] }) {
  return <dl className="stats">{items.map((item, index) => {
    const tone = item.tone ?? TONES[index % TONES.length];
    const Icon = item.icon;
    return <div key={item.label} className={`stat tone-${tone}`}>
      {Icon && <span className="stat-icon" aria-hidden="true"><Icon size={18} strokeWidth={2.2} /></span>}
      <dt>{item.label}</dt><dd>{item.value}</dd>{item.hint && <small>{item.hint}</small>}
    </div>;
  })}</dl>;
}

export type ToolLink = { href: string; label: string; note: string; icon?: LucideIcon; tone?: Tone };

/** Shortcuts as small colour cards. */
export function ToolLinks({ title = "Shortcuts", links }: { title?: string; links: ToolLink[] }) {
  return <section className="panel shortcuts"><h2>{title}</h2>
    <ul className="tools">{links.map((link, index) => {
      const Icon = link.icon;
      return <li key={link.href} className={`tone-${link.tone ?? TONES[(index + 1) % TONES.length]}`}>
        <Link href={link.href}>
          {Icon && <span className="tool-icon" aria-hidden="true"><Icon size={18} strokeWidth={2.2} /></span>}
          <span className="tool-text"><span>{link.label}</span><small>{link.note}</small></span>
          <ArrowRight className="tool-arrow" aria-hidden="true" size={16} />
        </Link>
      </li>;
    })}</ul>
  </section>;
}
