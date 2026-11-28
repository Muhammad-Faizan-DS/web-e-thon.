"use client";
import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Eye, EyeOff, Loader2, LogIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Alert } from "@/components/ui/alert";

type Role = "admin" | "examiner" | "candidate";
const ROLE_HOME: Record<Role, string> = { admin: "/admin", examiner: "/examiner", candidate: "/candidate" };

const DEMO: Array<{ label: string; role: Role; email: string }> = [
  { label: "Candidate", role: "candidate", email: "candidate@example.test" },
  { label: "Examiner", role: "examiner", email: "examiner@example.test" },
  { label: "Administrator", role: "admin", email: "admin@example.test" },
];

/**
 * Real sign-in: POST /api/auth/login runs the Auth.js credentials check and sets the session cookie,
 * then the user goes to ?next= (same-site paths only) or their role's dashboard.
 */
export function LoginForm({ showDemo, demoPassword }: { showDemo: boolean; demoPassword?: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get("next");
  // Homepage "Try it as" links: /login?as=candidate|examiner|admin pre-fills that demo account.
  const preset = showDemo ? DEMO.find((d) => d.role === params.get("as")) : undefined;
  const [email, setEmail] = React.useState(preset?.email ?? "");
  const [password, setPassword] = React.useState(preset && demoPassword ? demoPassword : "");
  const [reveal, setReveal] = React.useState(false);
  const [errors, setErrors] = React.useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);
  const passwordRef = React.useRef<HTMLInputElement>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const found: typeof errors = {};
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) found.email = "Enter a valid email address.";
    if (!password) found.password = "Enter your password.";
    setErrors(found);
    if (found.email || found.password) return;
    setPending(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin",
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const body = await res.json().catch(() => null) as { role?: Role; error?: { message?: string } } | null;
      if (!res.ok || !body?.role) {
        setFormError(body?.error?.message ?? "That email and password don't match an active account.");
        setPending(false);
        passwordRef.current?.select();
        return;
      }
      const dest = next && next.startsWith("/") && !next.startsWith("//") ? next : ROLE_HOME[body.role];
      router.replace(dest);
      router.refresh();
    } catch {
      setFormError("Can't reach the server. Check your connection and try again.");
      setPending(false);
    }
  }

  function fillDemo(address: string) {
    setEmail(address);
    setErrors({});
    if (demoPassword) setPassword(demoPassword);
    else passwordRef.current?.focus();
  }

  return (
    <>
      <form method="post" onSubmit={onSubmit} noValidate className="mt-8 space-y-5">
        {formError && <Alert tone="danger">{formError}</Alert>}
        <div className="space-y-1.5">
          <Label htmlFor="email">Email</Label>
          <Input id="email" type="email" inputMode="email" spellCheck={false} autoComplete="username" value={email}
            onChange={(e) => setEmail(e.target.value)} aria-invalid={!!errors.email} aria-describedby={errors.email ? "email-err" : undefined} />
          {errors.email && <p id="email-err" className="text-sm text-danger">{errors.email}</p>}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="password">Password</Label>
          <div className="relative">
            <Input ref={passwordRef} id="password" type={reveal ? "text" : "password"} autoComplete="current-password" value={password}
              onChange={(e) => setPassword(e.target.value)} className="pr-11"
              aria-invalid={!!errors.password} aria-describedby={errors.password ? "pw-err" : undefined} />
            <button type="button" onClick={() => setReveal((v) => !v)} aria-pressed={reveal} aria-label={reveal ? "Hide password" : "Show password"}
              className="absolute inset-y-0 right-0 grid w-10 cursor-pointer place-items-center rounded-r-md text-muted-foreground hover:text-foreground">
              {reveal ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
          {errors.password && <p id="pw-err" className="text-sm text-danger">{errors.password}</p>}
        </div>
        <Button type="submit" className="mt-2 w-full rounded-xl border-2 border-[var(--sticker-line)] font-semibold shadow-[var(--pop-shadow-sm)] hover:-translate-y-px hover:shadow-[var(--pop-shadow)] active:translate-y-px active:shadow-none" size="lg" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : <LogIn />} {pending ? "Signing in…" : "Sign in"}
        </Button>
        <p className="text-xs text-muted-foreground">Forgotten your password? Ask your exam administrator to reset it.</p>
      </form>
      {showDemo && (
        <section aria-labelledby="demo-title" className="mt-10 border-t pt-6">
          <h3 id="demo-title" className="text-[13px] font-semibold">Demo accounts</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Fictional data. {demoPassword ? <>Password for all: <span className="font-mono">{demoPassword}</span></> : "Use the seed password from your setup."}
          </p>
          <ul className="mt-3 divide-y rounded-lg border bg-surface">
            {DEMO.map((d) => (
              <li key={d.email}>
                <button type="button" onClick={() => fillDemo(d.email)}
                  className="flex w-full cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-left text-sm transition-colors hover:bg-surface-2"
                  aria-label={`Use the ${d.label} demo account`}>
                  <span className="font-medium">{d.label}</span>
                  <span className="font-mono text-xs text-muted-foreground">{d.email}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
