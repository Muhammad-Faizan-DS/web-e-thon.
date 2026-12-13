"use client";

import { useEffect, type RefObject } from "react";
import { message } from "../client";
import { monitorCamera } from "../camera";
import type { Signal } from "./signals";

const camera = {
  returned: "Thanks, your face is visible again.",
  off: "Your camera is off or blocked. Turn it back on and allow it for this site: after 10 minutes without it the attempt is voided for review.",
  noFace: "No face detected. Stay in view: after 10 minutes away the attempt is voided for review.",
  several: "More than one person is in view. This is flagged for your examiner.",
  offCentre: "Center your face in the camera.",
};

/** Camera-checked exams: runs face detection on this device and turns each warning into a signal and a notice. */
export function useCameraMonitor({ active, video, signal, setNotice }: {
  active: boolean; video: RefObject<HTMLVideoElement | null>;
  signal: (type: Signal, extra?: { frames?: string[] }) => Promise<void>; setNotice: (update: string | ((text: string) => string)) => void;
}) {
  useEffect(() => {
    if (!active || !video.current) return;
    let dispose: (() => void) | undefined;
    let stopped = false;
    void monitorCamera(video.current, (type, frames) => {
      setNotice(type === "camera_return" ? camera.returned
        : type === "camera_no_face" ? (frames.length ? camera.noFace : camera.off)
        : type === "camera_multiple_faces" ? camera.several : camera.offCentre);
      void signal(type, frames.length ? { frames } : {});
    }, () => setNotice((text) => text === camera.several || text === camera.offCentre ? "Thanks, you're back in view." : text))
      .then((stop) => { if (stopped) stop(); else dispose = stop; })
      .catch((cause) => setNotice(message(cause)));
    return () => { stopped = true; dispose?.(); };
  }, [active, setNotice, signal, video]);
}
