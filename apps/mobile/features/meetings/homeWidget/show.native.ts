import type { CalendarEvent } from "../protocol";
import { hasVoltra } from "../liveCard/voltraDoor";
import { widgetPlan } from "./plan";
import { widgetCard } from "./layout";

let sent: { key: string } | undefined;
/** One at a time: iOS may run two writes in either order, and clearing at sign-out must be the last one. */
let writing: Promise<void> = Promise.resolve();

export function showOnHomeWidget(meetings: readonly CalendarEvent[] | null, complete = true): void {
  if (!hasVoltra()) return;
  try {
    const plan = widgetPlan(meetings, Date.now(), complete);
    // The first entry always starts now, even when the day hasn't changed.
    const key = JSON.stringify(plan.map(({ at, next, known }, index) => [index ? at : 0, next, known]));
    if (sent?.key === key) return;
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- absent from older apps.
    const { Voltra }: typeof import("@use-voltra/ios") = require("@use-voltra/ios");
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- absent from older apps.
    const { scheduleWidget }: typeof import("@use-voltra/ios-client") = require("@use-voltra/ios-client");
    const entries = plan.map((moment) => ({
      date: new Date(moment.at),
      variants: widgetCard(moment, Voltra),
    }));
    const request = { key };
    sent = request;
    writing = writing.then(async () => {
      // Newer words took this one's place while it waited.
      if (sent === request) await scheduleWidget("home", entries);
    }).catch(() => {
      if (sent === request) sent = undefined;
    });
  } catch {
    sent = undefined;
  }
}
