/**
 * A change a person's AI makes to their own Google Calendar
 * (`tools/calendarWrite.js`): the control plane checks the limits, picks the
 * calendar (one of the token's person's own connections that granted
 * `calendar.events`), finds the event and makes the change. `check` asks only
 * whether it could go, and changes nothing.
 *
 * Answers `{ ok: true, calendar }` or `{ ok: false, refused }`.
 */

const REFUSALS = new Set([
  "invalid",
  "not_allowed",
  "no_calendar",
  "calendar_read_only",
  "hourly_limit",
  "daily_limit",
  "not_found",
  "ambiguous",
  "has_guests",
  "needs_end",
  "not_organizer",
  "not_invited",
  "other_calendar",
  "not_configured",
  "unavailable",
]);

const READ_REFUSALS = new Set(["invalid", "not_allowed", "no_calendar", "other_calendar", "rate_limited", "reconnect_required", "ai_access_needed", "unavailable"]);

/** A live read waits longer than the control plane's own bounded Google calls. */
const READ_TIMEOUT_MS = 25_000;
/**
 * A change waits for Google's answer too. At the default 8 s a create that
 * took longer still landed, was told to the model as failed, and was sent
 * again ("Serving at church" twice, a review of 2026-10-24).
 */
export const CHANGE_TIMEOUT_MS = 30_000;

/** What Google said when it refused a change (`gatewayRoutes/calendarWrite.ts`), checked again here: a status, a reason code, one short line. */
function googleSaid(said) {
  if (!Number.isInteger(said?.status) || said.status < 100 || said.status > 599) return {};
  const reason = typeof said.reason === "string" && /^[A-Za-z]{1,40}$/.test(said.reason) ? said.reason : null;
  const message =
    typeof said.message === "string" ? said.message.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, " ").trim().slice(0, 200) : "";
  return { google: { status: said.status, ...(reason !== null ? { reason } : {}), ...(message !== "" ? { message } : {}) } };
}

/** A whole day or a date-time with its offset, as `calendarWrite.js` takes one. */
const NEW_END = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2}))?$/;

export function createCalendarMethods({ post }) {
  return {
    /**
     * Days of the person's own calendars, read live from Google
     * (`tools/calendarRead.js`): one entry per calendar per day, rendered
     * with its events fenced. Nothing of it is kept on either side.
     */
    async personCalendarDays(accessToken, expectedWorkspaceId, { date, days, account }) {
      // `account` reads that one connected calendar only (`gatewayRoutes/personCalendar.ts`); left out, all of them.
      const body = { accessToken, expectedWorkspaceId, date, days, ...(account === undefined ? {} : { account }) };
      const answer = await post("/gateway/calendar/days", body, { timeoutMs: READ_TIMEOUT_MS });
      const names = (list) => (Array.isArray(list) ? list.filter((entry) => typeof entry === "string") : []);
      if (answer?.ok === true && Array.isArray(answer.days)) {
        const valid = answer.days.filter(
          (day) => typeof day?.address === "string" && typeof day?.date === "string" && typeof day?.text === "string",
        );
        return { ok: true, days: valid, unanswered: names(answer.unanswered), reconnect: names(answer.reconnect), aiAccess: names(answer.aiAccess) };
      }
      return { ok: false, refused: READ_REFUSALS.has(answer?.refused) ? answer.refused : "unavailable", reconnect: names(answer?.reconnect), aiAccess: names(answer?.aiAccess) };
    },
    async changePersonCalendar(accessToken, expectedWorkspaceId, change, { check = false } = {}) {
      const answer = await post("/gateway/calendar/event", { accessToken, expectedWorkspaceId, change, check }, { timeoutMs: CHANGE_TIMEOUT_MS });
      if (answer?.ok === true && typeof answer.calendar === "string") {
        // A move or cancel checked names who it would tell (`calendarGate.js` asks first when anybody).
        const guests = Array.isArray(answer.guests) ? answer.guests.filter((name) => typeof name === "string" && name !== "").slice(0, 10) : [];
        const meet = typeof answer.meet === "string" && /^https:\/\/meet\.google\.com\/[a-z0-9-]{1,64}$/i.test(answer.meet) ? answer.meet : null;
        // A create sent again finds the event the first made (`gatewayRoutes/calendarWrite.ts`).
        // A move's new end the control plane worked out from the event's own length (`calendarTimes.js` `keptEnd`).
        const newEnd = typeof answer.new_end === "string" && NEW_END.test(answer.new_end) ? answer.new_end : null;
        return {
          ok: true,
          calendar: answer.calendar,
          guests,
          ...(answer.existing === true ? { existing: true } : {}),
          ...(meet !== null ? { meet } : {}),
          ...(newEnd !== null ? { new_end: newEnd } : {}),
        };
      }
      const refused = REFUSALS.has(answer?.refused) ? answer.refused : "unavailable";
      // The accounts Google said can only be read, by address alone (`gatewayRoutes/calendarWrite.ts`).
      const accounts = refused === "calendar_read_only" && Array.isArray(answer?.accounts)
        ? answer.accounts.filter((address) => typeof address === "string" && /^[^\s@]{1,64}@[^\s@]{1,190}$/.test(address)).slice(0, 5)
        : [];
      return { ok: false, refused, ...(accounts.length > 0 ? { accounts } : {}), ...googleSaid(answer?.google) };
    },
  };
}
