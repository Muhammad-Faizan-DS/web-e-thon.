"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};
const forHour = (hour: number) => hour < 5 ? "Burning the midnight oil" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

/** Time-of-day hello in the viewer's own time zone (the server renders a neutral fallback). */
export function Greeting() {
  return <>{useSyncExternalStore(subscribe, () => forHour(new Date().getHours()), () => "Welcome back")}</>;
}
