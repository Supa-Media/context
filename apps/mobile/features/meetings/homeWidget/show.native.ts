import type { CalendarEvent } from "../protocol";
import { hasVoltra } from "../liveCard/voltraDoor";
import { widgetPlan } from "./plan";
import { DAY_LINK, widgetCard } from "./layout";

let sent: { key: string } | undefined;

export function showOnHomeWidget(meetings: readonly CalendarEvent[] | null): void {
  if (!hasVoltra()) return;
  try {
    const plan = widgetPlan(meetings, Date.now());
    // The first entry always starts now, even when the day hasn't changed.
    const key = JSON.stringify(plan.map(({ at, next, known }, index) => [index ? at : 0, next, known]));
    if (sent?.key === key) return;
    const { Voltra }: typeof import("@use-voltra/ios") = require("@use-voltra/ios");
    const { scheduleWidget }: typeof import("@use-voltra/ios-client") = require("@use-voltra/ios-client");
    const entries = plan.map((moment) => ({
      date: new Date(moment.at),
      variants: widgetCard(moment, Voltra),
      deepLinkUrl: DAY_LINK,
    }));
    const request = { key };
    sent = request;
    void scheduleWidget("home", entries).catch(() => {
      if (sent === request) sent = undefined;
    });
  } catch {
    sent = undefined;
  }
}
