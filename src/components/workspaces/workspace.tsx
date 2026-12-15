"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AnswerResponse, AttemptState, CandidateQuestion } from "@/lib/contracts/core";
import type { WorkspacePreferences } from "@/lib/contracts/operations";
import { Feedback, Status } from "./common";
import { message, request, RequestError, useResource } from "./client";
import { isDesktop } from "./device";
import { stopCamera } from "./camera";
import { useServerClock } from "./exam/use-server-clock";
import { useAnswerSync } from "./exam/use-answer-sync";
import { useIntegrityWatch } from "./exam/use-integrity-watch";
import { useCameraMonitor } from "./exam/use-camera-monitor";
import { ExamAlerts, FinishedScreen, plural, StartScreen } from "./exam/screens";
import { Scratchpad } from "./exam/scratchpad";
import type { Signal } from "./exam/signals";

type Props = { attemptId: string; userId: string; name: string; back: string; sandbox?: boolean; allowPaste?: boolean; cameraRequired?: boolean; title?: string };

/**
 * The candidate's exam screen. The parts live in ./exam: the server clock, saving answers (offline-safe), the
 * integrity watch (fullscreen, tabs, shortcuts), the camera, and the start, finished and alert screens.
 * This file wires them together and renders the question and the navigator.
 */
export function AttemptWorkspace({ attemptId, userId, name, back, sandbox, allowPaste, cameraRequired, title }: Props) {
  const heading = sandbox ? `Sandbox · ${title ?? "exam preview"}` : title ?? "Exam";
  const shortId = userId.slice(0, 8).toUpperCase();
  const api = "/api/attempts/" + encodeURIComponent(attemptId);
  const scope = `secureexam:${userId}:${attemptId}`;
  const shell = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const token = useRef("");
  const activeQuestion = useRef<CandidateQuestion | undefined>(undefined);
  const [attempt, setAttempt] = useState<AttemptState>();
  const [question, setQuestion] = useState<CandidateQuestion>();
  const [answer, setAnswer] = useState<AnswerResponse>(null);
  const [started, setStarted] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [superseded, setSuperseded] = useState(false);
  const [asking, setAsking] = useState(false);
  const [acknowledged, setAcknowledged] = useState<string[]>([]);
  const prefs = useResource<WorkspacePreferences>("/api/me/prefs");
  const { now, currentTime, sync } = useServerClock();
  const remaining = attempt && now ? Math.max(0, Math.ceil((Date.parse(attempt.deadlineAt) - now) / 1_000)) : 0;
  const inProgress = attempt?.status === "in_progress" && !superseded;
  const fullscreenRequired = attempt?.integrityMode !== "standard";
  const expired = Boolean(now) && remaining === 0;
  const liveAttemptId = attempt?.id;

  const apply = useCallback(({ data, serverNow }: { data: AttemptState; serverNow?: string }) => {
    setAttempt((previous) => ({ ...previous, ...data, announcements: data.announcements ?? previous?.announcements }));
    if (serverNow) sync(serverNow);
    if (data.status !== "in_progress") {
      stopCamera();
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    }
  }, [sync]);

  const updateError = useCallback((cause: unknown) => {
    if (cause instanceof RequestError && cause.code === "SESSION_SUPERSEDED") {
      setSuperseded(true);
      setError("Exam continued in another window.");
      return;
    }
    setError(message(cause));
  }, []);

  const { pending, online, flush, queue, latest, settled } = useAnswerSync({ api, scope, token, activeQuestion, updateError, setNotice, setError });

  const loadQuestion = useCallback(async (position?: number) => {
    const { data } = await request<CandidateQuestion>(api + "/questions/" + (position ?? "current"), "GET", undefined, { "x-exam-session-id": token.current });
    activeQuestion.current = data;
    setQuestion(data);
    setAnswer(latest(data));
  }, [api, latest]);

  const heartbeat = useCallback(async (takeover = false) => {
    const result = await request<AttemptState>(api + "/heartbeat", "POST",
      takeover ? { takeover: true, deviceCheck: isDesktop() } : { sessionId: token.current });
    if (result.data.sessionId) {
      token.current = result.data.sessionId;
      sessionStorage.setItem(scope, result.data.sessionId);
    }
    apply(result);
    setError((current) => current === "Exam continued in another window." ? current : "");
    return result.data;
  }, [api, scope, apply]);

  const signal = useCallback((type: Signal, extra: { chars?: number; frames?: string[] } = {}) => {
    if (!token.current || !navigator.onLine) return Promise.resolve();
    return request(api + "/events", "POST", { sessionId: token.current, type, qid: activeQuestion.current?.id, ...extra }).then(() => {}).catch((cause) => {
      if (cause instanceof RequestError && cause.code === "SESSION_SUPERSEDED") updateError(cause);
    });
  }, [api, updateError]);

  const watching = started && inProgress;
  const { away, setAway, tabWarning, setTabWarning } = useIntegrityWatch({
    active: watching, fullscreenRequired, api, token, activeQuestion, signal, currentTime, heartbeat, apply, updateError,
  });
  useCameraMonitor({ active: watching && Boolean(cameraRequired), video, signal, setNotice });
  const blocked = !inProgress || !remaining || Boolean(attempt?.reviewUntil) || away !== null || Boolean(tabWarning);

  useEffect(() => {
    let mounted = true;
    request<AttemptState>(api).then((result) => { if (mounted) apply(result); }).catch((cause) => { if (mounted) updateError(cause); });
    return () => { mounted = false; };
  }, [api, apply, updateError]);

  useEffect(() => {
    if (!inProgress) return;
    const timer = setInterval(() => {
      if (started && token.current && navigator.onLine) void heartbeat().then(() => flush()).catch(updateError);
    }, 15_000);
    return () => clearInterval(timer);
  }, [inProgress, started, heartbeat, flush, updateError]);

  // At zero the server finalises the attempt; ask every 3 s until it has.
  useEffect(() => {
    if (!liveAttemptId || !inProgress || !expired) return;
    const timer = setInterval(() => {
      if (navigator.onLine) void request<AttemptState>(api).then(apply).catch(updateError);
    }, 3_000);
    return () => clearInterval(timer);
  }, [api, apply, liveAttemptId, inProgress, expired, updateError]);

  function setResponse(value: AnswerResponse) {
    if (!question || question.locked || blocked) return;
    setAnswer(value);
    queue(question, value);
  }

  async function enter() {
    setBusy(true); setError("");
    try {
      if (!isDesktop()) throw new Error("This exam can only be taken on a desktop or laptop computer.");
      // Standard mode only logs signals, so it never requires fullscreen. Review and strict modes do.
      if (attempt?.integrityMode !== "standard" && !document.fullscreenElement) {
        try { await shell.current?.requestFullscreen(); }
        catch {
          throw new Error("Your browser did not allow fullscreen. Select Try again and accept the fullscreen prompt.");
        }
      }
      // Acknowledge rules on the server first: that starts the clock and consumes the activation key.
      const began = await request<AttemptState>(api + "/begin", "POST", { takeover: true, deviceCheck: isDesktop() });
      apply(began);
      if (began.data.sessionId) {
        token.current = began.data.sessionId;
        sessionStorage.setItem(scope, began.data.sessionId);
      }
      const data = began.data;
      if (data.status === "in_progress" && token.current) {
        for (let second = 3; second > 0; second--) {
          setCountdown(second);
          await new Promise((resolve) => setTimeout(resolve, 1_000));
        }
        setCountdown(0);
        setStarted(true);
        if (!data.reviewUntil) await loadQuestion();
        void flush();
      }
    } catch (cause) { updateError(cause); }
    finally { setBusy(false); }
  }

  async function action(handler: () => Promise<void>, flushFirst = false) {
    if (busy || !token.current) return;
    setBusy(true); setError("");
    try {
      if (flushFirst && !(await settled())) throw new Error("Wait until your queued answers have synced.");
      await handler();
    } catch (cause) { updateError(cause); }
    finally { setBusy(false); }
  }

  function explain(explanation: string) {
    void action(async () => {
      if (fullscreenRequired && !document.fullscreenElement) await shell.current?.requestFullscreen().catch(() => {});
      await request(api + "/explanation", "POST", { sessionId: token.current, explanation });
      await heartbeat();
      await loadQuestion(question?.position);
      setAway(null);
      void flush();
    });
  }

  function go(position: number) {
    void action(async () => {
      if (!attempt || blocked) return;
      if (position === attempt.currentIndex + 1 && !attempt.palette[position - 1]?.seen) {
        apply(await request<AttemptState>(api + "/next", "POST", { sessionId: token.current }));
      }
      await loadQuestion(position);
    });
  }

  function lock() {
    if (!question || blocked) return;
    void action(async () => {
      await request(api + "/answers/" + question.id + "/lock", "POST", { sessionId: token.current });
      await loadQuestion(question.position);
      apply(await request<AttemptState>(api));
    }, true);
  }

  function flag() {
    if (!question || blocked) return;
    void action(async () => {
      await request(api + "/answers/" + question.id + "/flag", "POST", { sessionId: token.current, flagged: !question.flagged });
      await loadQuestion(question.position);
      apply(await request<AttemptState>(api));
    });
  }

  function option(id: string) {
    setResponse(question?.type === "multi" ? (Array.isArray(answer) && answer.includes(id) ? answer.filter((value) => value !== id) : [...Array.isArray(answer) ? answer : [], id]) : id);
  }

  if (attempt && !inProgress) return <FinishedScreen attempt={attempt} superseded={superseded} heading={heading} attemptId={attemptId} sandbox={sandbox} back={back} />;
  const sectionOf = (sectionId: string | null | undefined) => attempt?.sections?.find((item) => item.id === sectionId);
  const currentSection = sectionOf(question?.sectionId);
  const seconds = String(remaining % 60).padStart(2, "0");
  const urgency = remaining <= 60 ? "critical" : remaining <= 300 ? "warning" : "normal";
  const answeredCount = attempt?.palette.filter((item) => item.answered).length ?? 0;
  const share = attempt?.totalQuestions ? answeredCount / attempt.totalQuestions : 0;
  // calm encouragement that only changes at milestones (no motion, no sound)
  const cheer = !attempt || answeredCount === 0 ? null
    : share >= 1 ? { tone: "mint", text: "Every question answered. Nice work! Review and submit when you're ready." }
      : share >= 0.5 ? { tone: "sky", text: "Over halfway there. Keep that pace!" }
        : { tone: "sun", text: "Great start. One question at a time." };

  return <div className="exam-shell" ref={shell} data-theme={prefs.data?.theme} data-font={prefs.data?.fontSize} onKeyDown={(event) => {
    if (blocked || !question || /INPUT|TEXTAREA|SELECT|BUTTON/.test((event.target as HTMLElement).tagName)) return;
    const key = event.key.toLowerCase();
    const index = Number(key) - 1;
    if (["1", "2", "3", "4"].includes(key) && question.options[index]) { event.preventDefault(); option(question.options[index].id); }
    if (key === "n" && attempt && question.position < attempt.totalQuestions) go(question.position + 1);
    if (key === "p" && question.position > 1) go(question.position - 1);
    if (key === "l") lock();
    if (key === "f") flag();
  }}>
    <div className="exam-status" aria-live="polite"><Feedback error={error} note={notice} pending={!attempt && !error} />
      {started && remaining > 0 && remaining <= 300 && <p className="notice">{remaining <= 60 ? "Less than one minute remains." : "Less than five minutes remain."}</p>}
      {started && remaining === 0 && <p className="notice" role="status">Time is up. SecureExam is finalizing your attempt.</p>}</div>
    {!started && attempt && <StartScreen attempt={attempt} heading={heading} remaining={remaining} allowPaste={allowPaste} countdown={countdown}
      busy={busy} error={error} back={back} onEnter={() => void enter()} />}
    {started && attempt && <>
      <div className="exam-watermark" aria-hidden="true">{Array.from({ length: 12 }, (_, i) => <span key={i}>{name} · {shortId}</span>)}</div>
      <section className="panel exam-toolbar"><div><h2>{heading}</h2>
        <p className="watermark">{name} · ID {shortId}{currentSection && (attempt.sections?.length ?? 0) > 1 ? ` · ${currentSection.title}` : ""}</p></div>
        <div className="exam-clock"><span className="timer" data-urgency={urgency} aria-label={`${Math.floor(remaining / 60)} minutes and ${seconds} seconds remaining`}>{Math.floor(remaining / 60)}:{seconds}</span>
        <span className="save-chip" data-state={online ? pending ? "saving" : "saved" : "offline"} role="status">{online ? pending ? `Saving · ${pending} queued` : "Saved ✓" : `Offline · ${pending} queued`}</span></div>
        <div className="exam-progress"><div className="exam-progress-track" role="progressbar" aria-label="Questions answered" aria-valuemin={0}
          aria-valuemax={attempt.totalQuestions} aria-valuenow={answeredCount}><span style={{ width: `${attempt.totalQuestions ? (answeredCount / attempt.totalQuestions) * 100 : 0}%` }} /></div>
          <span className="exam-progress-label">{answeredCount} of {attempt.totalQuestions} answered</span></div></section>
      <ExamAlerts attempt={attempt} away={away} tabWarning={tabWarning} fullscreenRequired={fullscreenRequired} now={now} currentTime={currentTime} busy={busy}
        onExplain={explain} onFullscreen={() => void shell.current?.requestFullscreen().catch(updateError)}
        onCloseAway={() => setAway(null)} onCloseTab={() => setTabWarning("")} />
      {attempt.announcements?.some((item) => !item.read && !acknowledged.includes(item.id)) && <section className="panel announcement-strip" aria-live="polite">
        {attempt.announcements.filter((item) => !item.read && !acknowledged.includes(item.id)).slice(0, 3).map((item) => <div key={item.id} className="announcement">
          <div><strong>{item.private ? "Message from your examiner" : "Announcement"}</strong><p>{item.message}</p></div>
          <button onClick={() => { setAcknowledged((list) => [...list, item.id]); void request("/api/announcements/" + item.id + "/ack", "POST").catch(updateError); }}>Got it</button>
        </div>)}</section>}
      <div className="layout"><section className="panel" onPaste={(event) => {
        if (!allowPaste) { event.preventDefault(); void signal("paste_blocked", { chars: Math.min(24_000, event.clipboardData.getData("text").length) }); }
      }} onCopy={(event) => { event.preventDefault(); void signal("copy_blocked"); }} onCut={(event) => { event.preventDefault(); void signal("cut_blocked"); }}
      onContextMenu={(event) => { event.preventDefault(); void signal("contextmenu_blocked"); }}
      onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); void signal("drop_blocked"); }}>
        {question ? <><div className="section-row"><h2>Question {question.position} of {attempt.totalQuestions}</h2>{question.locked && <Status value="locked" />}</div>
          {currentSection?.instructions && question.position === currentSection.firstPosition && <p className="notice section-note"><strong>{currentSection.title}.</strong> {currentSection.instructions}</p>}
          <div className="exam-split" data-layout={prefs.data?.layout}>
            <div className="stem"><p>{question.text}</p><small>{plural(question.marks, "mark")}</small></div>
            <fieldset disabled={blocked || question.locked}><legend>Your answer</legend>
              {question.type === "written" ? <label>Written response<textarea value={typeof answer === "string" ? answer : ""} onChange={(event) => {
                const before = typeof answer === "string" ? answer.length : 0;
                // Typing adds a few characters at a time. A large block arriving at once, with paste blocked, came from
                // autofill, an extension or a typing tool: only its length is noted, never the text.
                if (!allowPaste && event.target.value.length - before >= 40) void signal("text_inserted", { chars: event.target.value.length - before });
                setResponse(event.target.value);
              }} maxLength={24_000} /></label>
                : <div className="option-list">{question.options.map(({ id, text }, index) => <label className="check answer" key={id}>
                  <input type={question.type === "multi" ? "checkbox" : "radio"} name="choice" checked={Array.isArray(answer) ? answer.includes(id) : answer === id}
                    onChange={() => option(id)} /><span>{index + 1}. {text}</span></label>)}</div>}
            </fieldset>
          </div>
          <div className="actions"><button disabled={busy || blocked || question.position <= 1} onClick={() => go(question.position - 1)}>Previous</button>
            <button disabled={busy || blocked || question.locked} onClick={lock}>Lock answer</button>
            <button disabled={busy || blocked} onClick={flag}>{question.flagged ? "Remove flag" : "Flag for review"}</button>
            <button className="primary" disabled={busy || blocked || question.position >= attempt.totalQuestions} onClick={() => go(question.position + 1)}>Next question</button></div>
        </> : <p className="muted">The current question will appear when the workspace is ready.</p>}
      </section><aside className="panel navigator"><h2>Question navigator</h2><p>{plural(attempt.openCount, "open question")}{attempt.openLimit === null ? "" : ` of ${attempt.openLimit} allowed`}</p>
        {cheer && <p className={`nav-cheer tone-${cheer.tone}`}>{cheer.text}</p>}
        {(attempt.sections?.length ? attempt.sections : [{ id: "all", title: "", firstPosition: 1, count: attempt.totalQuestions }]).map((group) => <div key={group.id}>
          {(attempt.sections?.length ?? 0) > 1 && <h3 className="palette-heading">{group.title}</h3>}
          <div className="palette">{attempt.palette.filter((item) => item.position >= group.firstPosition && item.position < group.firstPosition + group.count).map((item) =>
            <button key={item.position} disabled={busy || blocked || !item.seen}
              aria-label={`Question ${item.position}${item.locked ? ", locked" : ""}${item.flagged ? ", flagged" : ""}${!item.seen ? ", not released" : ""}`}
              aria-current={question?.position === item.position} data-answered={item.answered} data-locked={item.locked} data-flagged={item.flagged}
              data-seen={item.seen} onClick={() => go(item.position)}>{item.position}{item.flagged ? "•" : ""}</button>)}</div></div>)}
        <p className="palette-legend"><span data-k="answered">Answered</span><span data-k="locked">Locked</span><span data-k="flagged">Flagged</span><span data-k="unseen">Not released</span></p>
        <p><small>Keyboard shortcuts: 1–4 answer, N/P navigate, L lock, F flag.</small></p>
        {!sandbox && (attempt.handRaisedAt ? <div className="ask"><p className="notice">Your examiner has been asked. Keep working; the reply appears above.</p>
          <button disabled={busy} onClick={() => void action(async () => {
            await request(api + "/hand", "POST", { sessionId: token.current, raised: false });
            setAttempt((previous) => previous && { ...previous, handRaisedAt: null });
          })}>Lower hand</button></div>
          : asking ? <form className="ask" onSubmit={(event) => {
            event.preventDefault();
            const note = String(new FormData(event.currentTarget).get("note") ?? "");
            void action(async () => {
              const { data } = await request<{ handRaisedAt: string }>(api + "/hand", "POST", { sessionId: token.current, raised: true, message: note || undefined });
              setAttempt((previous) => previous && { ...previous, handRaisedAt: data.handRaisedAt });
              setAsking(false);
            });
          }}><label>Question for the examiner (optional)<input name="note" maxLength={300} placeholder="e.g. Question 4 seems to have two answers" /></label>
            <div className="actions"><button type="button" onClick={() => setAsking(false)}>Cancel</button><button className="primary" disabled={busy}>Ask</button></div></form>
          : <button disabled={busy || blocked} onClick={() => setAsking(true)}>Ask examiner</button>)}
        <button className="primary" disabled={busy || blocked} onClick={() => void action(async () => {
          apply(await request<AttemptState>(api)); setConfirm(true);
        }, true)}>Review and submit</button>
        {confirm && <div role="group" aria-label="Submission summary"><p>{attempt.palette.filter((item) => !item.answered).length} unanswered · {attempt.openCount} open · {attempt.palette.filter((item) => item.flagged).length} flagged</p>
          <div className="palette">{attempt.palette.filter((item) => item.seen && (!item.answered || !item.locked || item.flagged)).map((item) =>
            <button key={item.position} onClick={() => { setConfirm(false); go(item.position); }} aria-label={`Go to question ${item.position}`}>{item.position}</button>)}</div>
          <div className="actions"><button onClick={() => setConfirm(false)}>Keep working</button>
            <button className="primary" disabled={busy || blocked} onClick={() => void action(async () => {
              apply(await request<AttemptState>(api + "/submit", "POST", { sessionId: token.current }));
              sessionStorage.removeItem(scope); setConfirm(false);
            }, true)}>Submit attempt</button></div></div>}
      </aside></div>
      <Scratchpad scope={scope} />
      {cameraRequired && <video ref={video} width={160} height={120} muted playsInline aria-label="Camera preview for your exam" />}
    </>}
  </div>;
}
