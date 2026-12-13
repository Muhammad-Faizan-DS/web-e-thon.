"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { AWAY_GRACE_SECONDS, type AttemptState, type CandidateQuestion } from "@/lib/contracts/core";
import { request } from "../client";
import type { Signal } from "./signals";

/** A departure from the exam: when it started and, once the candidate is back, when they returned. */
export type Away = { since: number; back: number | null };
type KeyboardLock = { lock?: () => Promise<void>; unlock?: () => void };

type Options = {
  active: boolean; fullscreenRequired: boolean; api: string;
  token: RefObject<string>; activeQuestion: RefObject<CandidateQuestion | undefined>;
  signal: (type: Signal) => Promise<void>; currentTime: () => number;
  heartbeat: () => Promise<unknown>; apply: (result: { data: AttemptState }) => void; updateError: (cause: unknown) => void;
};

/**
 * Watches the candidate while the exam runs (PRD §9). Leaving fullscreen, hiding the tab or leaving the window is
 * reported and starts a 20-second countdown; in review and strict modes, still being away at zero asks the server to
 * apply the mode's rule (a pause, or voiding for review). The server checks the time itself. Tab shortcuts are blocked
 * with a warning, and closing the tab asks for confirmation. Developer tools, printing, a docked side panel and a second
 * screen are noted for review only.
 */
export function useIntegrityWatch({ active, fullscreenRequired, api, token, activeQuestion, signal, currentTime, heartbeat, apply, updateError }: Options) {
  const [away, setAwayState] = useState<Away | null>(null);
  const awayRef = useRef<Away | null>(null);
  const violationTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastShortcut = useRef(0);
  const [tabWarning, setTabWarning] = useState("");
  const setAway = useCallback((value: Away | null) => { awayRef.current = value; setAwayState(value); }, []);

  useEffect(() => {
    if (!active) return;
    const reportAway = (kind: "fullscreen_exit" | "visibility_hidden" | "window_blur") => {
      void signal(kind);
      // One countdown per departure: a tab switch fires several of these events.
      if (awayRef.current && awayRef.current.back === null) return;
      setAway({ since: currentTime(), back: null });
      if (!fullscreenRequired) return; // practice: noted only, no deadline
      clearTimeout(violationTimer.current);
      violationTimer.current = setTimeout(() => {
        violationTimer.current = undefined;
        void request<AttemptState>(api + "/violation", "POST", { sessionId: token.current }).then(apply).catch(updateError);
      }, AWAY_GRACE_SECONDS * 1_000 + 300);
    };
    const returnToExam = () => {
      const current = awayRef.current;
      if (!current || current.back !== null || document.hidden || !document.hasFocus() || (fullscreenRequired && !document.fullscreenElement)) return;
      clearTimeout(violationTimer.current);
      violationTimer.current = undefined;
      setAway({ ...current, back: currentTime() });
      void signal("return").then(() => heartbeat()).catch(updateError);
    };
    const fullscreen = () => document.fullscreenElement ? returnToExam() : reportAway("fullscreen_exit");
    const visibility = () => document.hidden ? reportAway("visibility_hidden") : returnToExam();
    const blur = () => reportAway("window_blur");
    const hidden = () => {
      if (token.current) navigator.sendBeacon(api + "/events", new Blob([JSON.stringify({
        sessionId: token.current, type: "page_hidden", qid: activeQuestion.current?.id,
      })], { type: "application/json" }));
    };
    document.addEventListener("fullscreenchange", fullscreen);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("blur", blur); window.addEventListener("focus", returnToExam); window.addEventListener("pagehide", hidden);
    // Leaving fullscreen during the start countdown happens before these listeners exist: count it now.
    if (fullscreenRequired && !document.fullscreenElement && (!awayRef.current || awayRef.current.back !== null)) reportAway("fullscreen_exit");
    return () => {
      document.removeEventListener("fullscreenchange", fullscreen); document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("blur", blur); window.removeEventListener("focus", returnToExam); window.removeEventListener("pagehide", hidden);
    };
  }, [active, activeQuestion, api, apply, currentTime, fullscreenRequired, heartbeat, setAway, signal, token, updateError]);

  useEffect(() => () => clearTimeout(violationTimer.current), []);

  // While away, the tab title counts down, so the warning is visible from the other tab too.
  const awaySince = away && away.back === null ? away.since : null;
  useEffect(() => {
    if (awaySince === null) return;
    const original = document.title;
    const tick = () => {
      const left = Math.max(0, AWAY_GRACE_SECONDS - Math.floor((currentTime() - awaySince) / 1_000));
      document.title = !fullscreenRequired ? "Your practice exam is waiting" : left > 0 ? `(${left}s) Return to your exam` : "Return to your exam now";
    };
    tick();
    const timer = setInterval(tick, 1_000);
    return () => { clearInterval(timer); document.title = original; };
  }, [awaySince, currentTime, fullscreenRequired]);

  // Tab shortcuts: in fullscreen, Chrome and Edge let the exam capture Ctrl+T / Ctrl+N / Ctrl+W / Ctrl+Tab (Keyboard Lock),
  // so they are blocked with a warning instead of leaving. Closing or reloading the tab asks for confirmation.
  useEffect(() => {
    if (!active) return;
    const keyboard = (navigator as Navigator & { keyboard?: KeyboardLock }).keyboard;
    const lockKeys = () => { if (document.fullscreenElement) void keyboard?.lock?.().catch(() => {}); };
    lockKeys();
    const shortcut = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const mod = event.ctrlKey || event.metaKey;
      // Developer tools (F12, Ctrl+Shift+I/J/C, Cmd+Option+I/J/C, view source) and printing are blocked and noted too.
      const devtools = key === "f12" || (event.ctrlKey && event.shiftKey && ["i", "j", "c"].includes(key))
        || (event.metaKey && event.altKey && ["i", "j", "c", "u"].includes(key)) || (mod && key === "u");
      if (devtools || (mod && key === "p")) {
        event.preventDefault();
        event.stopPropagation();
        setTabWarning(devtools ? "You tried to open developer tools." : "You tried to print the exam.");
        if (Date.now() - lastShortcut.current > 2_000) { lastShortcut.current = Date.now(); void signal(devtools ? "devtools_blocked" : "print_blocked"); }
        return;
      }
      const attempted = mod && (key === "t" || key === "n") ? "open a new tab or window"
        : mod && key === "w" ? "close the exam tab"
        : (mod && (key === "tab" || key === "pageup" || key === "pagedown" || /^[1-9]$/.test(key))) || (event.altKey && key === "tab") ? "switch to another tab or window"
        : "";
      if (!attempted) return;
      event.preventDefault();
      event.stopPropagation();
      setTabWarning(`You tried to ${attempted}.`);
      if (Date.now() - lastShortcut.current > 2_000) { lastShortcut.current = Date.now(); void signal("tab_shortcut_blocked"); }
    };
    const leaving = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    document.addEventListener("fullscreenchange", lockKeys);
    window.addEventListener("keydown", shortcut, true);
    window.addEventListener("beforeunload", leaving);
    return () => {
      document.removeEventListener("fullscreenchange", lockKeys);
      window.removeEventListener("keydown", shortcut, true);
      window.removeEventListener("beforeunload", leaving);
      keyboard?.unlock?.();
    };
  }, [active, signal]);

  // Things a page cannot block but can notice. Each is noted once per occurrence for a person to review.
  useEffect(() => {
    if (!active) return;
    // A second screen: Chrome and Edge say whether the desktop spans several displays.
    if ((window.screen as Screen & { isExtended?: boolean }).isExtended) void signal("extra_screen");
    // A panel docked beside the page (developer tools, an AI side panel such as Gemini in Chrome) takes width from the page
    // while the window stays the same size. Zoom changes are factored out through devicePixelRatio.
    const baseRatio = window.devicePixelRatio;
    const chrome = () => window.outerWidth - window.innerWidth * (window.devicePixelRatio / baseRatio);
    const baseline = chrome();
    let panelOpen = false;
    const resized = () => {
      const open = chrome() - baseline > 160;
      if (open && !panelOpen) void signal("side_panel_open");
      panelOpen = open;
    };
    const print = () => void signal("print_blocked");
    window.addEventListener("resize", resized);
    window.addEventListener("beforeprint", print);
    return () => { window.removeEventListener("resize", resized); window.removeEventListener("beforeprint", print); };
  }, [active, signal]);

  return { away, setAway, tabWarning, setTabWarning };
}
