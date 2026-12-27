// Which meetings a filter keeps: the Meetings table in the app and the
// gateway's `list_meetings` ask the same question here, so a person and their
// AI app are never shown different meetings for the same words.

/** `YYYY-MM-DD`. */
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Words folded for matching: lower case, accents dropped, separators as spaces. */
function folded(text) {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[-_/:]+/g, " ");
}

const wordsOf = (text) => folded(text).split(/\s+/).filter(Boolean);

/** Whether every word of `asked` is in `text`, each at the start of a word there. */
function names(text, asked) {
  const words = wordsOf(asked);
  const there = ` ${wordsOf(text).join(" ")}`;
  return words.every((word) => there.includes(` ${word}`));
}

/** Whether `value` is a real day written `YYYY-MM-DD`. */
export function isDay(value) {
  if (typeof value !== "string" || !DAY.test(value)) return false;
  const at = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value;
}

/**
 * Whether one meeting is kept.
 *
 * `person` is anybody the note names: in its attendees, its title or its
 * folder, since a call written up by hand often has no attendees. `query` is
 * words, all of them somewhere in the title, people or path. `from` and `to`
 * are days, both included; a meeting with no date is in no range.
 *
 * @param {{ title: string, people: readonly string[], path: string, when: string }} meeting
 * @param {{ person?: string, query?: string, from?: string, to?: string }} filter
 * @returns {boolean}
 */
export function meetingMatches(meeting, { person, query, from, to } = {}) {
  const everything = [meeting.title, ...meeting.people, meeting.path].join(" ");
  if (person && !meeting.people.some((name) => names(name, person)) && !names(`${meeting.title} ${meeting.path}`, person)) return false;
  if (query && !names(everything, query)) return false;
  const day = String(meeting.when ?? "").slice(0, 10);
  if ((from || to) && !DAY.test(day)) return false;
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
}

/** The people a meeting note's front matter names, whichever way the list was written. */
export function meetingPeople(attendees) {
  const list = Array.isArray(attendees) ? attendees : String(attendees ?? "").split(",");
  return list.map((name) => String(name ?? "").trim()).filter(Boolean);
}
