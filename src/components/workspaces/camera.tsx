"use client";

import { useRef, useState } from "react";
import type { FaceDetector } from "@mediapipe/tasks-vision";
import { message, request } from "./client";

type CameraSignal = "camera_no_face" | "camera_multiple_faces" | "camera_out_of_frame" | "camera_return";
type CameraSession = { stream: MediaStream; detector: FaceDetector };
let camera: CameraSession | undefined;
let using: Promise<CameraSession> | undefined;

async function openCamera() {
  if (camera?.stream.getVideoTracks().some((track) => track.readyState === "live")) return camera;
  if (using) return using;
  stopCamera(); // a camera that was unplugged or turned off: release it before opening it again
  using = (async () => {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Camera access requires a supported browser over HTTPS or localhost.");
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240 }, audio: false });
    try {
      const { FaceDetector, FilesetResolver } = await import("@mediapipe/tasks-vision");
      const wasm = await FilesetResolver.forVisionTasks("/models/vision");
      const detector = await FaceDetector.createFromOptions(wasm, {
        baseOptions: { modelAssetPath: "/models/vision/blaze_face_short_range.tflite" }, runningMode: "VIDEO", minDetectionConfidence: 0.5,
      });
      camera = { stream, detector };
      return camera;
    } catch {
      stream.getTracks().forEach((track) => track.stop());
      throw new Error("Camera detection could not start. Try again or request an exception from your examiner.");
    }
  })();
  try { return await using; } finally { using = undefined; }
}

export function stopCamera() {
  if (!camera) return;
  camera.stream.getTracks().forEach((track) => track.stop());
  camera.detector.close();
  camera = undefined;
}

async function prepareVideo(video: HTMLVideoElement) {
  const active = await openCamera();
  video.srcObject = active.stream;
  await video.play();
  if (video.readyState < 2) await new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new Error("The camera did not provide an image.")), 5_000);
    video.addEventListener("loadeddata", () => { window.clearTimeout(timeout); resolve(); }, { once: true });
  });
  return active;
}

function detect(video: HTMLVideoElement, detector: FaceDetector): CameraSignal | null {
  const { detections } = detector.detectForVideo(video, performance.now());
  if (detections.length > 1) return "camera_multiple_faces";
  const box = detections[0]?.boundingBox;
  if (!box || box.width <= 0 || box.height <= 0) return "camera_no_face";
  // Out of frame only when a real part of the face is cut off: a face close to a laptop camera often
  // touches an edge, so ask for at least 80 % of the detected face box to be inside the picture.
  const visibleWidth = Math.min(box.originX + box.width, video.videoWidth) - Math.max(box.originX, 0);
  const visibleHeight = Math.min(box.originY + box.height, video.videoHeight) - Math.max(box.originY, 0);
  const visible = Math.max(0, visibleWidth) * Math.max(0, visibleHeight) / (box.width * box.height);
  return visible < 0.8 ? "camera_out_of_frame" : null;
}

const gateAdvice: Record<CameraSignal, string> = {
  camera_no_face: "We couldn't see a face. Check the lighting and that nothing covers the camera, then try again.",
  camera_multiple_faces: "More than one face is in view. Make sure only you are in front of the camera, then try again.",
  camera_out_of_frame: "Part of your face is outside the picture. Center yourself in the preview, then try again.",
  camera_return: "",
};

/**
 * Looks at the camera for up to three seconds and passes once three frames in a row show one face in view.
 * A single frame is not enough: a blink, a head turn or a webcam still adjusting its exposure would fail a real person.
 */
async function checkFrames(video: HTMLVideoElement, detector: FaceDetector): Promise<CameraSignal | null> {
  const seen: CameraSignal[] = [];
  let good = 0;
  const until = performance.now() + 3_000;
  while (performance.now() < until) {
    const status = detect(video, detector);
    if (!status && ++good >= 3) return null;
    if (status) { good = 0; seen.push(status); }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  // Report the problem seen most often, so the advice matches what the camera showed.
  const counts = new Map<CameraSignal, number>();
  for (const status of seen) counts.set(status, (counts.get(status) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "camera_no_face";
}

function stillJpeg(video: HTMLVideoElement) {
  const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 240 });
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Camera still could not be captured.");
  context.drawImage(video, 0, 0, 320, 240);
  return canvas.toDataURL("image/jpeg", 0.5);
}

/**
 * Looks at the camera, then posts one still to the server so startAttempt can trust a gate attestation
 * (not a forged client `cameraReady` flag).
 */
export function CameraGate({ examId, onReady }: { examId: string; onReady: (ready: boolean) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState({ busy: false, text: "" });
  async function check() {
    if (!video.current) return;
    onReady(false);
    setState({ busy: true, text: "" });
    try {
      const active = await prepareVideo(video.current);
      const status = await checkFrames(video.current, active.detector);
      if (status) {
        setState({ busy: false, text: gateAdvice[status] });
        return;
      }
      await request(`/api/exams/${examId}/camera-ready`, "POST", { frame: stillJpeg(video.current) });
      onReady(true);
      setState({ busy: false, text: "Camera check passed." });
    } catch (error) {
      setState({ busy: false, text: message(error) });
      stopCamera();
    }
  }
  return <section className="panel"><h2>Camera check</h2>
    <p>Face detection runs on this device. Integrity warnings may capture three still frames for examiner review. Audio is disabled.</p>
    <video ref={video} muted playsInline width={240} height={180} aria-label="Your camera preview" />
    <div><button disabled={state.busy} onClick={() => void check()}>{state.busy ? "Checking camera…" : "Consent and check camera"}</button></div>
    <p aria-live="polite">{state.text}</p>
  </section>;
}

/** How long a problem must last before it is reported, so one blink or head turn never raises a warning. */
const persistFor: Record<Exclude<CameraSignal, "camera_return">, number> = {
  camera_no_face: 5_000, camera_multiple_faces: 3_000, camera_out_of_frame: 3_000,
};

/**
 * Checks the camera every 1.5 s during the exam. A problem is reported once it has lasted long enough (persistFor),
 * then at most once per 20 s for each kind of problem (PRD §9). `cleared` is called when the candidate is back in view.
 * A camera that cannot be used (blocked after a refresh, unplugged, turned off) counts as "no face": it is reported with
 * no frames, which starts the server's absence clock, and the camera is retried every 10 s until it works again.
 */
export async function monitorCamera(video: HTMLVideoElement, warning: (signal: CameraSignal, frames: string[]) => void, cleared?: () => void) {
  let active: CameraSession | undefined;
  let lastTry = 0;
  const live = () => Boolean(active?.stream.getVideoTracks().some((track) => track.readyState === "live"));
  async function reopen() {
    if (live() || performance.now() - lastTry < 10_000) return;
    lastTry = performance.now();
    try { active = await prepareVideo(video); } catch { active = undefined; }
  }
  await reopen();
  let current: CameraSignal | null = null;
  let since = 0;
  const lastSent = new Map<CameraSignal, number>();
  let busy = false;
  let cancelled = false;
  let absent = false;
  let warned = false;
  const timer = setInterval(async () => {
    if (busy || cancelled) return;
    busy = true;
    try {
      await reopen();
      const usable = live() && video.readyState >= 2;
      const signal = usable ? detect(video, active!.detector) : "camera_no_face";
      const now = performance.now();
      if (signal !== current) { current = signal; since = now; }
      const capture = () => {
        const frames: string[] = [];
        const context = usable ? Object.assign(document.createElement("canvas"), { width: 320, height: 240 }).getContext("2d") : null;
        if (!context) return frames;
        for (let i = 0; i < 3 && !cancelled; i++) {
          context.drawImage(video, 0, 0, 320, 240);
          frames.push(context.canvas.toDataURL("image/jpeg", 0.5));
        }
        return frames;
      };
      if (!signal) {
        // Tell the server the face is back so the 10-minute absence clock stops (stills required — no bare flag).
        // Prefer three frames; accept fewer so a partial capture does not leave them falsely away.
        if (absent) {
          const frames = capture();
          if (frames.length >= 1) {
            absent = false;
            warning("camera_return", frames);
          }
          // If capture yielded nothing, keep absent so the next tick retries instead of stuck-away.
        }
        else if (warned) cleared?.();
        warned = false;
        return;
      }
      if (signal !== "camera_no_face" && absent) {
        const frames = capture();
        if (frames.length >= 1) {
          absent = false;
          warning("camera_return", frames);
        }
      }
      if (now - since < persistFor[signal as keyof typeof persistFor] || now - (lastSent.get(signal) ?? -Infinity) < 20_000) return;
      const frames = capture();
      if (!cancelled) warning(signal, frames);
      if (signal === "camera_no_face") absent = true;
      warned = true;
      lastSent.set(signal, now);
    } finally { busy = false; }
  }, 1_500);
  return () => { cancelled = true; clearInterval(timer); stopCamera(); };
}
