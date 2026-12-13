"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";

/** A private drawing pad and notes for the candidate, kept only in this browser. */
export function Scratchpad({ scope }: { scope: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [notes, setNotes] = useState("");
  const [erase, setErase] = useState(false);
  const [usable, setUsable] = useState(true);
  useEffect(() => {
    // localStorage exists only in the browser, so it is read after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    try { setNotes(localStorage.getItem(scope + ":notes") ?? ""); }
    catch { setUsable(false); }
  }, [scope]);
  function draw(event: PointerEvent<HTMLCanvasElement>, begin: boolean) {
    const element = event.currentTarget;
    if (begin) element.setPointerCapture(event.pointerId);
    else if (!element.hasPointerCapture(event.pointerId)) return;
    const ctx = element.getContext("2d");
    if (!ctx) return;
    const box = element.getBoundingClientRect();
    const x = (event.clientX - box.left) * element.width / box.width;
    const y = (event.clientY - box.top) * element.height / box.height;
    ctx.globalCompositeOperation = erase ? "destination-out" : "source-over";
    ctx.lineWidth = erase ? 18 : 2; ctx.lineCap = "round";
    if (begin) { ctx.beginPath(); ctx.moveTo(x, y); }
    else { ctx.lineTo(x, y); ctx.stroke(); }
  }
  return <details className="panel"><summary>Scratchpad</summary>
    <div className="actions"><button aria-pressed={!erase} onClick={() => setErase(false)}>Pen</button><button aria-pressed={erase} onClick={() => setErase(true)}>Eraser</button>
      <button onClick={() => canvas.current?.getContext("2d")?.clearRect(0, 0, 800, 240)}>Clear drawing</button></div>
    <canvas ref={canvas} className="scratchpad" width={800} height={240} onPointerDown={(event) => draw(event, true)} onPointerMove={(event) => draw(event, false)} aria-label="Scratch drawing area" />
    <label>Personal notes<textarea value={notes} onChange={(event) => {
      setNotes(event.target.value);
      if (usable) try { localStorage.setItem(scope + ":notes", event.target.value); } catch { setUsable(false); }
    }} /></label>
  </details>;
}
