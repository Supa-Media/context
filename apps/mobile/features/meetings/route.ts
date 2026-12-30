/**
 * Where meeting capture lives, as one string.
 *
 * Beside the feature, so a caller imports one thing — the shape
 * `features/workspace/create.ts` uses for `NEW_WORKSPACE_ROUTE` and
 * `features/onboarding/route.ts` for `WELCOME_ROUTE`.
 *
 * **Its own module, with no imports at all**, and that is the point rather than
 * tidiness. The console's rail is what navigates here, and the console must not
 * pull the meetings controller, the capture modules and their audio plumbing
 * into its own module graph to learn one path. `features/meetings/index.ts`
 * re-exports it for anyone already inside the feature.
 *
 * It is not a `ConsoleRoute`. `/meetings` sits outside `/console`, so putting it
 * in that union would mean `routeForPath` pretending it can parse a URL it never
 * sees — the same reason `onClaimContext` and `onCreateWorkspace` are callbacks
 * on `ConsoleRail` rather than routes.
 */
export const MEETINGS_ROUTE = "/meetings";

/**
 * The console, starting a meeting as it opens: where the home-screen widget's
 * `?quickAction=meeting` goes on an iPad, so its Record still records.
 * `?meetings=1` opens the right panel's Meetings and nothing else. Both ride
 * beside `?map=1` and `?trash=1`, and the console takes them off once done.
 */
export const MEETINGS_RECORD_HREF = "/console?meetings=record";

/** A recording, started wherever this layout keeps its meetings: a phone's page of them, or the console. */
export const MEETINGS_RECORD_ROUTE = `${MEETINGS_ROUTE}?quickAction=meeting`;

/** What `?meetings=` asks of the console: the panel, the panel and a recording, or nothing. */
export type MeetingsPanelAsk = "open" | "record" | null;

/** `?meetings=`, read the way `mapFromQuery` reads `?map=1`. Anything we did not write is nothing. */
export function meetingsPanelFromQuery(value: string | string[] | undefined): MeetingsPanelAsk {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === "1") return "open";
  if (raw === "record") return "record";
  return null;
}

/**
 * What the console does with a `?meetings=` ask, decided once and pure.
 *
 *  - `wait`: a recording was asked for and the controller is not ready yet — a
 *    cold start from the widget asks before it is configured, as the list's did;
 *  - `clear`: no panel here (a phone), so only the parameter comes off;
 *  - `record`: start a meeting, which opens the panel on it;
 *  - `open`: open the panel on Meetings — also what a Record becomes when a
 *    meeting is already running, or where nothing can record.
 */
export function meetingsAskAction({
  ask,
  hasAside,
  canRecord,
  ready,
  live,
}: {
  ask: Exclude<MeetingsPanelAsk, null>;
  hasAside: boolean;
  canRecord: boolean;
  ready: boolean;
  live: boolean;
}): "wait" | "clear" | "record" | "open" {
  if (!hasAside) return "clear";
  if (ask !== "record" || !canRecord) return "open";
  if (!ready) return "wait";
  return live ? "open" : "record";
}

/** One meeting: `/meetings/mtg_…`. The list and the live screen share a route. */
export function meetingHref(id: string): string {
  return `${MEETINGS_ROUTE}/${id}`;
}

/** The Meetings table, in the console's document slot. A phone has the page of its own, `MEETINGS_ROUTE`. */
export const MEETINGS_ALL = "all";
export const MEETINGS_ALL_HREF = `/console?meeting=${MEETINGS_ALL}`;

/** One meeting where a note would be, on a layout with the files beside it. */
export function meetingInConsoleHref(id: string): string {
  return `/console?meeting=${id}`;
}

/** `?meeting=`: a meeting's id, the table, or nothing. What is not one of ours is nothing. */
export function meetingFromQuery(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === undefined) return null;
  return raw === MEETINGS_ALL || /^mtg_[A-Za-z0-9_-]{1,80}$/.test(raw) ? raw : null;
}

/** `?meeting=` rides the landing's redirect to a workspace, so an address with no workspace in it still opens the meeting. */
export function withMeetingAsk(href: string, value: string | string[] | undefined): string {
  const at = meetingFromQuery(value);
  return at === null ? href : `${href}${href.includes("?") ? "&" : "?"}meeting=${at}`;
}
