"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { AnswerResponse, CandidateQuestion } from "@/lib/contracts/core";
import { clearAcknowledged, putDraft, readDrafts, type Change } from "@/hooks/exam-offline";
import { request, RequestError } from "../client";

type Options = {
  api: string; scope: string; token: RefObject<string>; activeQuestion: RefObject<CandidateQuestion | undefined>;
  updateError: (cause: unknown) => void; setNotice: (text: string) => void; setError: (text: string) => void;
};

/**
 * Answers are saved locally first (IndexedDB, so a refresh or a dropped connection loses nothing), then sent in
 * batches. Every change carries a sequence number: the server keeps the newest, and a change is dropped from the
 * queue only once the server has acknowledged that exact number. Failed sends retry with backoff up to 8 s.
 */
export function useAnswerSync({ api, scope, token, activeQuestion, updateError, setNotice, setError }: Options) {
  const changes = useRef(new Map<string, Change>());
  const sending = useRef<Promise<boolean> | null>(null);
  const retry = useRef(0);
  const backoff = useRef(800);
  const [pending, setPending] = useState(0);
  const [online, setOnline] = useState(true);

  const flush = useCallback(async function send(): Promise<boolean> {
    if (sending.current) return sending.current;
    // Send exactly the fields the save contract allows, whatever else a queued change may carry.
    const batch = [...changes.current.values()].map(({ qid, response, seq }) => ({ qid, response, seq }));
    if (!batch.length) return true;
    if (!token.current || !navigator.onLine) return false;
    const flight = (async () => {
      try {
        const { data } = await request<{ saved: Array<{ qid: string; seq: number }> }>(api + "/answers", "PUT", { sessionId: token.current, answers: batch });
        for (const ack of data.saved) {
          if (changes.current.get(ack.qid)?.seq === ack.seq) changes.current.delete(ack.qid);
          if (activeQuestion.current?.id === ack.qid) activeQuestion.current.seq = Math.max(activeQuestion.current.seq, ack.seq);
        }
        setPending(changes.current.size);
        backoff.current = 800;
        await clearAcknowledged(scope, data.saved).catch(() => {});
        if (changes.current.size) {
          window.clearTimeout(retry.current);
          retry.current = window.setTimeout(() => void send(), 800);
        } else { setNotice("All changes saved."); setError(""); }
        return true;
      } catch (cause) {
        if (cause instanceof RequestError) updateError(cause);
        else {
          setNotice("Changes queued on this device.");
          backoff.current = Math.min(backoff.current * 2, 8_000);
          window.clearTimeout(retry.current);
          retry.current = window.setTimeout(() => void send(), backoff.current);
        }
        return false;
      } finally { sending.current = null; }
    })();
    sending.current = flight;
    return flight;
  }, [activeQuestion, api, scope, setError, setNotice, token, updateError]);

  /** Queues a new answer for a question, stores it on the device and sends it shortly after. */
  const queue = useCallback((question: CandidateQuestion, response: AnswerResponse) => {
    const previous = changes.current.get(question.id);
    const change = { qid: question.id, seq: Math.max(previous?.seq ?? 0, question.seq) + 1, response };
    changes.current.set(question.id, change);
    setPending(changes.current.size);
    void putDraft(scope, change).catch(() => setNotice("Disk storage is unavailable. Keep this tab open until changes are saved."));
    window.clearTimeout(retry.current);
    retry.current = window.setTimeout(() => void flush(), 800);
  }, [flush, scope, setNotice]);

  /** The answer to show for a question: a queued change that is newer than the server's copy wins. */
  const latest = useCallback((question: CandidateQuestion) => {
    const queued = changes.current.get(question.id);
    return queued && queued.seq > question.seq ? queued.response : question.response;
  }, []);

  /** True once every queued answer is on the server (tries twice), so a submit never leaves answers behind. */
  const settled = useCallback(async () =>
    (await flush()) && (changes.current.size === 0 || ((await flush()) && changes.current.size === 0)), [flush]);

  useEffect(() => {
    let mounted = true;
    void readDrafts(scope).catch(() => []).then((drafts) => {
      if (!mounted) return;
      changes.current = new Map(drafts.map((draft) => [draft.qid, draft]));
      setPending(changes.current.size);
    });
    const sync = () => { setOnline(navigator.onLine); if (navigator.onLine && token.current) void flush(); };
    sync();
    window.addEventListener("online", sync); window.addEventListener("offline", sync);
    return () => {
      mounted = false;
      window.clearTimeout(retry.current);
      window.removeEventListener("online", sync); window.removeEventListener("offline", sync);
    };
  }, [flush, scope, token]);

  return { pending, online, flush, queue, latest, settled };
}
