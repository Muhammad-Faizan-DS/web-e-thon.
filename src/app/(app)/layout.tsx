import type { ReactNode } from "react";
// Order matters: the skin restyles the base at equal specificity, so it must load second.
import "./portal-base.css";
import "./portal-skin.css";

/** Signed-in area (admin, examiner, candidate). Both stylesheets are scoped to .portal-root so they never touch the homepage. */
export default function AppLayout({ children }: { children: ReactNode }) {
  return <div className="portal-root">{children}</div>;
}
