"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};
const iso = (value: string) => new Date(value);

/** A date/time in the viewer's own zone and locale (the server renders a stable UTC fallback). */
export function LocalTime({ value, options = { dateStyle: "medium", timeStyle: "short" } }: { value: string; options?: Intl.DateTimeFormatOptions }) {
  const text = useSyncExternalStore(subscribe,
    () => iso(value).toLocaleString(undefined, options),
    () => iso(value).toLocaleString("en-GB", { ...options, timeZone: "UTC" }));
  return <time dateTime={value}>{text}</time>;
}

/** Tear-off calendar chip: month on top, big day number below. */
export function DateChip({ value }: { value: string }) {
  // snapshots must be primitives (a fresh array each call would re-render forever)
  const [month, day] = useSyncExternalStore(subscribe,
    () => `${iso(value).toLocaleString(undefined, { month: "short" })}|${iso(value).getDate()}`,
    () => `${iso(value).toLocaleString("en-GB", { month: "short", timeZone: "UTC" })}|${iso(value).getUTCDate()}`,
  ).split("|");
  return <span className="date-chip" aria-hidden="true"><span>{month}</span><strong>{day}</strong></span>;
}
