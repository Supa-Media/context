/**
 * Where a tapped alert goes. The alert carries only a random id, because its payload passes through Expo and Apple; the
 * gateway says which thread it is, to a person who may open it (`apps/mcp/src/live/phonesRoute.js`). Pure.
 */

import { MAIL_HOME, mailHref, mailSlugFrom } from "../../console/mail/page/mailAddress";
import type { AskPhones } from "./phoneAlerts";

const ALERT_ID = /^[0-9a-f]{32}$/;

/** The id in an alert's `data`, or in this screen's address. Anything else is not ours. */
export function alertIdFrom(value: unknown): string | null {
  return typeof value === "string" && ALERT_ID.test(value) ? value : null;
}

/** The app's own page for a tapped alert. Under `(app)`, so signing in comes first and leads back to it. */
export const alertHref = (id: string): string => `/alert/${id}`;

/**
 * `gone` is one answer for another person's alert, access taken away, a missing note and an old alert, so the screen
 * can't tell anybody which. `unsure` is no answer: worth asking again.
 */
export type AlertPlace = { to: "thread"; slug: string; thread: string | null; href: string } | { to: "gone" } | { to: "unsure" };

export async function placeOfAlert(id: string, ask: AskPhones): Promise<AlertPlace> {
  const answer = await ask({ open: id });
  if (answer === null || answer.status >= 500 || answer.status === 429 || answer.status === 401) return { to: "unsure" };
  const opens = answer.status === 200 ? (answer.body as { opens?: Record<string, unknown> | null } | null)?.opens : null;
  if (opens === null || opens === undefined) return { to: "gone" };
  const { slug, noteId, thread, kind, path } = opens;
  if (typeof slug !== "string" || typeof thread !== "string" || typeof path !== "string") return { to: "gone" };
  if (kind === "mention" || kind === "reply") {
    const href = `/console/@${encodeURIComponent(slug)}?note=${encodeURIComponent(path)}&comment=${encodeURIComponent(thread)}`;
    return { to: "thread", slug, thread: null, href };
  }
  // A mail thread is kept as `<note id>:<thread>`; the address names it within its note.
  const own = thread.startsWith(`${String(noteId)}:`) ? thread.slice(String(noteId).length + 1) : thread;
  return { to: "thread", slug, thread: own, href: mailHref(slug, { ...MAIL_HOME, note: path, thread: own }) };
}

const bare = (thread: string): string => thread.split("~")[0]!;

/** The mail thread on screen, from the address, or null. */
export function threadOnScreen(pathname: string, thread: string | string[] | undefined): { slug: string; thread: string } | null {
  const slug = mailSlugFrom(pathname);
  const open = Array.isArray(thread) ? thread[0] : thread;
  return slug === null || open === undefined || open === "" ? null : { slug, thread: bare(open) };
}

/** Whether an alert is for the thread the person is reading, which needs no banner. Unsure is no: showing it loses nothing. */
export async function isOnScreen(id: string | null, reading: { slug: string; thread: string } | null, ask: AskPhones): Promise<boolean> {
  if (id === null || reading === null) return false;
  const place = await placeOfAlert(id, ask).catch(() => null);
  return place?.to === "thread" && place.thread !== null && place.slug === reading.slug && bare(place.thread) === reading.thread;
}
