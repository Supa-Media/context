/** What the Usage page's PostHog questions share (`usageAnalytics.ts`, `usageAudience.ts`): sites, days, and rows. */

import { ACTIVE_EVENT, BUTTON_EVENT } from "@context/shared";

/** The sites the tab draws a card for, in order. */
export const USAGE_SITES = ["context.lc", "tex.lc"] as const;
export const DAY_MS = 86_400_000;

/** The days the window covers, oldest first, ending today (UTC). */
export function windowDays(days: number, now: number): string[] {
  const today = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate());
  return Array.from({ length: days }, (_, index) => new Date(today - (days - 1 - index) * DAY_MS).toISOString().slice(0, 10));
}

/** `toDateTime('2026-10-21 00:00:00')`: built from a number, never from a request. */
export function at(ms: number): string {
  return `toDateTime('${new Date(ms).toISOString().slice(0, 19).replace("T", " ")}', 'UTC')`;
}

export const SITE_LIST = USAGE_SITES.map((host) => `'${host}'`).join(", ");
export const COUNTED = `event IN ('$screen', '${ACTIVE_EVENT}', '${BUTTON_EVENT}')`;
export const SESSION = "toString(properties.$session_id)";
export const ACTION_LIST = "'landing_cta_clicked', 'tex_messages_opened', 'tex_contact_downloaded', 'tex_console_opened'";

export type Row = readonly unknown[];

/** A figure from PostHog, which may be a string; anything else is 0. */
export function count(value: unknown): number {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0;
}
