"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * The server owns time (PRD BR-05). This keeps a "now" in step with the server: every server answer carries
 * `serverNow`, and between answers the device's monotonic clock adds the time that has passed.
 */
export function useServerClock() {
  const clock = useRef({ server: 0, local: 0 });
  const [now, setNow] = useState(0);
  /** Server-synced "now" in ms (falls back to the device clock before the first server response). */
  const currentTime = useCallback(() => clock.current.server ? clock.current.server + performance.now() - clock.current.local : Date.now(), []);
  const sync = useCallback((serverNow: string) => {
    clock.current = { server: Date.parse(serverNow), local: performance.now() };
    setNow(clock.current.server);
  }, []);
  useEffect(() => {
    const timer = setInterval(() => { if (clock.current.server) setNow(clock.current.server + performance.now() - clock.current.local); }, 500);
    return () => clearInterval(timer);
  }, []);
  return { now, currentTime, sync };
}
