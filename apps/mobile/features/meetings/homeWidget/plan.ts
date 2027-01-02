import type { CalendarEvent } from "../protocol";

export interface WidgetMoment {
  at: number;
  next: { title: string; startsAt: number } | null;
  known: boolean;
}

/** `complete` is whether every calendar answered: only then can the rest of the day be called free. */
export function widgetPlan(meetings: readonly CalendarEvent[] | null, now: number, complete = true): WidgetMoment[] {
  if (meetings === null) return [{ at: now, next: null, known: false }];
  const midnight = new Date(now).setHours(24, 0, 0, 0);
  const upcoming = new Map<number, string>();
  for (const event of meetings) {
    const start = Date.parse(event.startsAt);
    const duration = Date.parse(event.endsAt) - start;
    if (start > now && start < midnight && duration > 0 && duration < 23 * 3_600_000 && !upcoming.has(start)) {
      upcoming.set(start, event.title);
    }
  }
  const moments: WidgetMoment[] = [];
  let at = now;
  for (const [startsAt, title] of [...upcoming].sort(([a], [b]) => a - b).slice(0, 24)) {
    moments.push({ at, next: { title, startsAt }, known: true });
    at = startsAt;
  }
  // If the timeline filled up, don't claim the rest of the day is free.
  moments.push({ at, next: null, known: complete && upcoming.size <= 24 });
  moments.push({ at: midnight, next: null, known: false });
  return moments;
}
