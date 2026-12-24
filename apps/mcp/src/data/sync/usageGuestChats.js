/**
 * Group-chat guests who start their own chat with Tex, in the Context usage source (`guest-chats.csv`; @supa SUPA-348):
 * one row per week, how many guests sent a group text that made Tex start working, tagged or not, and how many of them
 * texted Tex 1:1 within 7 days. The control plane counts them (`apps/convex/functions/lib/guestOwnChats.ts`), where the
 * guests' numbers stay, and answers a count under 5 as null: here it reads `<5`, as in `cohorts.csv`.
 *
 * The run asks for the count only while the sheet is there, so removing the sheet is the off switch on both sides.
 */

import { HIDDEN, MIN_COUNT, mondayOf } from "./usageCohorts.js";

export const GUEST_CHAT_SHEET = Object.freeze({
  file: "guest-chats.csv",
  key: "week",
  date: "week",
  keepDays: 400,
  optional: true,
  rows: "the count of group-chat guests who start their own chat",
  columns: [
    { name: "week", type: "date" },
    // Text, not numbers: a count can read `<5`.
    { name: "guests", type: "text" },
    { name: "own_chat", type: "text" },
    { name: "final", type: "number" },
  ],
});

/** A count as the sheet shows it. Anything that is not a whole number of 5 or more is hidden, whatever was answered. */
const shown = (count) => (Number.isInteger(count) && count >= MIN_COUNT ? String(count) : HIDDEN);

/** The export's weeks as rows: a Monday, two counts and whether they are final. Nothing else it carries is written. */
export function guestChatRows(weeks) {
  const rows = [];
  for (const entry of Array.isArray(weeks) ? weeks : []) {
    const at = typeof entry?.week === "string" && /^\d{4}-\d{2}-\d{2}$/.test(entry.week) ? Date.parse(`${entry.week}T00:00:00Z`) : Number.NaN;
    if (!Number.isFinite(at) || mondayOf(at) !== at) continue;
    rows.push({ week: entry.week, guests: shown(entry.guests), own_chat: shown(entry.ownChat), final: entry.final === true ? "1" : "0" });
  }
  return rows;
}

/**
 * What a run says when the export was cut. The guest count starts again from the newest chats every run, so nothing reads
 * the rest of it later, as the other lists do (`listsCut`; an older control plane sends only `cut`).
 */
export function cutSaid(exported) {
  const guests = exported.guestChatsCut === true;
  const said = [];
  if (!guests || exported.listsCut === true) said.push("Some rows were written, but there were more than one read holds; the next run reads the rest.");
  if (guests) said.push("There were more group chats or guests than one run can count, so guest-chats.csv is incomplete. Each run starts that count again, so the next one won't fill it in.");
  return said.join(" ");
}
