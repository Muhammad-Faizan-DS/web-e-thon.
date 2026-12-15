"use client";

import Link from "next/link";
import { AppWindow, Ban, CloudCheck, Lock, Maximize, Sparkles } from "lucide-react";
import { AWAY_GRACE_SECONDS, type AttemptState } from "@/lib/contracts/core";
import { Heading } from "../common";
import { VivaPrompt } from "../viva";
import { ReceiptLink } from "../receipt";
import { Confetti } from "@/components/fun/confetti";
import { ResultMood } from "@/components/fun/result-mood";
import { HourglassSticker, PlaneSticker, RocketSticker, ShieldSticker } from "@/components/fun/stickers";
import type { Away } from "./use-integrity-watch";

export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** Before the exam: the rules for this integrity mode, then the 3-2-1 countdown. */
export function StartScreen({ attempt, heading, remaining, allowPaste, countdown, busy, error, back, onEnter }: {
  attempt: AttemptState; heading: string; remaining: number; allowPaste?: boolean; countdown: number; busy: boolean; error: string; back: string; onEnter: () => void;
}) {
  return <section className="panel start-screen">
    <div className="start-hero"><RocketSticker className="start-sticker" />
      <div><p className="eyebrow">Ready when you are</p><h1>{heading}</h1>
        <p>{plural(attempt.totalQuestions, "question")} · {Math.ceil(remaining / 60)} minutes on the server clock
          {attempt.awaitingRules ? " once you start" : ""}. You&apos;ve got this.</p></div></div>
    <ul className="rules">
      {attempt.integrityMode !== "standard" && <li className="tone-coral"><span className="rule-icon"><Maximize aria-hidden="true" size={18} /></span>
        <span>The exam runs in fullscreen and new tabs are blocked. If you leave it or switch tabs, it&apos;s recorded and you have
        {" "}{AWAY_GRACE_SECONDS} seconds to come back{attempt.integrityMode === "strict"
        ? "; after that the attempt is voided and an administrator decides on any re-attempt" : "; after that the exam pauses for a short explanation"}.</span></li>}
      {attempt.integrityMode === "standard" && <li className="tone-mint"><span className="rule-icon"><Sparkles aria-hidden="true" size={18} /></span>
        <span>Practice mode: fullscreen is optional and activity is only logged. Relax and give it a go.</span></li>}
      <li className="tone-sky"><span className="rule-icon"><CloudCheck aria-hidden="true" size={18} /></span>
        <span>Answers save automatically, even offline. Your timer starts when you continue and then keeps running on the server.</span></li>
      <li className="tone-sun"><span className="rule-icon"><Ban aria-hidden="true" size={18} /></span>
        <span>Copy, paste and right-click are blocked inside the exam{allowPaste ? " (paste is allowed for you)" : ""}.</span></li>
      {attempt.openLimit !== null && <li className="tone-lilac"><span className="rule-icon"><Lock aria-hidden="true" size={18} /></span>
        <span>You can keep up to {plural(attempt.openLimit, "open question")} before you must lock one to continue.</span></li>}
    </ul>
    {countdown > 0 ? <p className="countdown" data-n={countdown} aria-live="assertive"><span>{countdown}</span></p> : <div className="actions">
      <button className="primary" disabled={busy || !remaining} onClick={onEnter}>{busy ? "Opening…" : error ? "Try again"
        : attempt.integrityMode === "standard" ? "Start" : "Enter fullscreen and start"}</button>
      <Link href={back} className="button">Back</Link></div>}
  </section>;
}

/** After the exam: submitted, voided for review, continued elsewhere, or (practice) the instant result. */
export function FinishedScreen({ attempt, superseded, heading, attemptId, sandbox, back }: {
  attempt: AttemptState; superseded: boolean; heading: string; attemptId: string; sandbox?: boolean; back: string;
}) {
  return <section className="panel submitted" aria-live="polite">
    {superseded ? <Heading title="Exam continued elsewhere" note="Your active session is in another tab or device." />
      : attempt.status === "voided" ? <div className="submit-hero tone-lilac"><ShieldSticker className="submit-sticker" />
        <div><p className="eyebrow">Attempt paused for review</p><h1>Hang tight. A person will look at this.</h1>
          <p>Nothing is decided automatically. Check the re-attempt status on your dashboard; most requests are answered quickly.</p></div></div>
      : attempt.result ? <ResultMood percentage={attempt.result.percentage} score={attempt.result.score} totalMarks={attempt.result.totalMarks}
        seed={attemptId} title={`${heading} · practice result, marked automatically`} />
      : <div className="submit-hero tone-pink">{!sandbox && <Confetti seed={attemptId.length * 31 + 5} pieces={70} />}<PlaneSticker className="submit-sticker" />
        <div><p className="eyebrow">Submitted</p><h1>{heading} is in. You did it!</h1>
          <p>Your answers are stored safely on the server. Take a breather. Your result appears here as soon as your examiner publishes it.</p></div></div>}
    {!superseded && attempt.status !== "voided" && <dl className="facts">
      {attempt.submittedAt && <div><dt>Submitted</dt><dd>{new Date(attempt.submittedAt).toLocaleString()}</dd></div>}
      <div><dt>Questions answered</dt><dd>{attempt.palette.filter((item) => item.answered).length} of {attempt.totalQuestions}</dd></div>
      <div><dt>Signals for review</dt><dd>{plural(attempt.incidentCount, "incident")}</dd></div></dl>}
    {!superseded && !sandbox && attempt.status !== "voided" && back.startsWith("/candidate") && <ReceiptLink attemptId={attemptId} />}
    {!superseded && !sandbox && attempt.status !== "voided" && back.startsWith("/candidate") && <VivaPrompt attemptId={attemptId} />}
    <div className="actions"><Link href={back} className="button primary">Back to my exams</Link>
      {attempt.result && !sandbox && <Link href="/candidate/results" className="button">View result details</Link>}</div>
  </section>;
}

/** The blocking dialogs during the exam: the review pause, "you left the exam", and a blocked tab shortcut. */
export function ExamAlerts({ attempt, away, tabWarning, fullscreenRequired, now, currentTime, busy, onExplain, onFullscreen, onCloseAway, onCloseTab }: {
  attempt: AttemptState; away: Away | null; tabWarning: string; fullscreenRequired: boolean; now: number; currentTime: () => number; busy: boolean;
  onExplain: (explanation: string) => void; onFullscreen: () => void; onCloseAway: () => void; onCloseTab: () => void;
}) {
  if (!attempt.reviewUntil && !away && !tabWarning) return null;
  const clock = now || currentTime();
  const awayLeft = away && away.back === null ? Math.min(AWAY_GRACE_SECONDS, Math.max(0, AWAY_GRACE_SECONDS - Math.floor((clock - away.since) / 1_000))) : 0;
  const awayFor = away ? Math.max(1, Math.round(((away.back ?? clock) - away.since) / 1_000)) : 0;
  const pauseLeft = attempt.reviewUntil ? Date.parse(attempt.reviewUntil) - now : 0;
  return <div className="exam-alert-backdrop">
    {attempt.reviewUntil ? <section className="exam-alert tone-sun" role="alertdialog" aria-modal="true" aria-labelledby="exam-alert-title">
      <HourglassSticker className="exam-alert-sticker" />
      <p className="eyebrow">Integrity review pause</p><h2 id="exam-alert-title">You were away for more than {AWAY_GRACE_SECONDS} seconds</h2>
      <p>Tell your examiner what happened. A person reads it; nothing is deducted automatically. You can continue after the pause.</p>
      <form onSubmit={(event) => { event.preventDefault(); onExplain(String(new FormData(event.currentTarget).get("explanation") ?? "")); }}>
        <label>What happened?<textarea name="explanation" required minLength={10} maxLength={2000} /></label>
        <button className="primary" disabled={busy || pauseLeft > 0}>Send explanation and continue{pauseLeft > 0 ? ` in ${Math.ceil(pauseLeft / 1_000)}s` : ""}</button></form>
    </section>
    : away ? <section className={`exam-alert ${away.back === null ? (fullscreenRequired ? "tone-coral" : "tone-sky") : "tone-mint"}`} role="alertdialog" aria-modal="true"
      aria-labelledby="exam-alert-title" aria-describedby="exam-alert-body">
      {away.back === null ? <>
        {fullscreenRequired ? <p className="exam-alert-count" aria-hidden="true">{awayLeft}</p> : <HourglassSticker className="exam-alert-sticker" />}
        <p className="eyebrow">You left the exam</p>
        <h2 id="exam-alert-title">{!fullscreenRequired ? "Your practice exam is waiting" : awayLeft > 0 ? `Come back within ${plural(awayLeft, "second")}` : "Come back now"}</h2>
        <p id="exam-alert-body" aria-live="polite">{!fullscreenRequired ? "You switched to another tab or window. In practice mode that is only noted."
          : `You switched tabs, opened another window or left fullscreen. It's recorded for your examiner. After ${AWAY_GRACE_SECONDS} seconds ${attempt.integrityMode === "strict" ? "this attempt is voided and an administrator decides on a re-attempt" : "the exam pauses until you explain what happened"}.`}</p>
        {fullscreenRequired ? <button className="primary" onClick={onFullscreen}><Maximize aria-hidden="true" size={16} />Return to fullscreen</button>
          : <button className="primary" onClick={onCloseAway}>Back to my exam</button>}
      </> : <>
        <ShieldSticker className="exam-alert-sticker" />
        <p className="eyebrow">Welcome back</p>
        <h2 id="exam-alert-title">You were away for {plural(awayFor, "second")}</h2>
        <p id="exam-alert-body">That&apos;s recorded for your examiner, who decides what it means. Stay on this screen until you submit.</p>
        <button className="primary" autoFocus onClick={onCloseAway}>Continue my exam</button>
      </>}
    </section>
    : <section className="exam-alert tone-coral" role="alertdialog" aria-modal="true" aria-labelledby="exam-alert-title" aria-describedby="exam-alert-body">
      <span className="exam-alert-icon" aria-hidden="true"><AppWindow size={34} /></span>
      <p className="eyebrow">Blocked during the exam</p>
      <h2 id="exam-alert-title">{tabWarning}</h2>
      <p id="exam-alert-body">Other tabs, windows and browser tools are off-limits until you submit. This attempt is noted for your examiner.</p>
      <button className="primary" autoFocus onClick={onCloseTab}>Back to my exam</button>
    </section>}
  </div>;
}
