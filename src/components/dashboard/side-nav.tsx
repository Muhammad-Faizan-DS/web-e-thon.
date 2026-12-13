"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState } from "react";
import { Award, BookOpen, Flag, House, Inbox, KeyRound, MonitorDot, PanelLeftClose, PanelLeftOpen, Plus, ScrollText, Settings, Users, type LucideIcon } from "lucide-react";
import type { Role } from "@/lib/contracts/core";
import { NAV_COOKIE } from "./nav-cookie";

type Tone = "mint" | "sun" | "coral" | "sky" | "pink" | "lilac";
const menus: Record<Role, Array<[string, string, LucideIcon, Tone]>> = {
  admin: [["Dashboard", "/admin", House, "mint"], ["Users", "/admin/users", Users, "sky"], ["Exam oversight", "/admin/exams", MonitorDot, "lilac"], ["Activation keys", "/admin/keys", KeyRound, "mint"],
    ["Re-attempt requests", "/admin/requests", Inbox, "sun"], ["Disputes", "/admin/disputes", Flag, "coral"], ["Audit log", "/admin/audit", ScrollText, "pink"]],
  examiner: [["Exams", "/examiner", House, "mint"], ["Create exam", "/examiner/exams/new", Plus, "sun"], ["Courses", "/examiner/courses", BookOpen, "lilac"], ["Re-attempt requests", "/examiner/requests", Inbox, "sky"],
    ["Disputes", "/examiner/disputes", Flag, "coral"]],
  candidate: [["My exams", "/candidate", House, "mint"], ["Results", "/candidate/results", Award, "sun"], ["My courses", "/candidate/courses", BookOpen, "sky"], ["Disputes", "/candidate/disputes", Flag, "coral"],
    ["Workspace settings", "/candidate/settings", Settings, "lilac"]],
};

export function SideNav({ role, collapsed: initial }: { role: Role; collapsed: boolean }) {
  // A past paper lives under My courses in the menu.
  const path = usePathname().replace(/^\/candidate\/papers(?=\/|$)/, "/candidate/courses");
  const nav = useRef<HTMLElement>(null);
  const [collapsed, setCollapsed] = useState(initial);
  const items = menus[role];
  // The longest matching prefix wins, so /examiner/exams/123 highlights "Exams" but /examiner/exams/new highlights "Create exam".
  const current = items.map(([, href]) => href).filter((href) => path === href || path.startsWith(href + "/"))
    .sort((a, b) => b.length - a.length)[0];

  function toggle() {
    const next = !collapsed;
    setCollapsed(next);
    nav.current?.closest<HTMLElement>(".app-frame")?.setAttribute("data-nav", next ? "collapsed" : "open");
    document.cookie = `${NAV_COOKIE}=${next ? "collapsed" : "open"}; path=/; max-age=31536000; samesite=lax`;
  }

  return <nav ref={nav} className="side-nav" aria-label="Main" data-collapsed={collapsed}>
    <div className="side-nav-items">
      {items.map(([label, href, Icon, tone]) => <Link key={href} href={href} className={`tone-${tone}`} aria-current={href === current ? "page" : undefined}
        title={collapsed ? label : undefined} aria-label={collapsed ? label : undefined}>
        <span className="side-nav-chip"><Icon aria-hidden="true" size={17} strokeWidth={2.1} /></span><span className="side-nav-label">{label}</span></Link>)}
    </div>
    <button type="button" className="side-nav-toggle" onClick={toggle} aria-expanded={!collapsed} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
      title={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
      {collapsed ? <PanelLeftOpen aria-hidden="true" size={17} /> : <PanelLeftClose aria-hidden="true" size={17} />}
      <span className="side-nav-label">Collapse</span>
    </button>
  </nav>;
}
