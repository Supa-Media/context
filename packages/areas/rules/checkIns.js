/** A check-in note and its answers. The shared routine clock decides when each round opens. */
import areaLines from "../../shared/src/areaLines.cjs";
import routines from "../../shared/src/routines.cjs";

const { list, text } = areaLines;
const { DEFAULT_ROUTINE_TIME_ZONE, nextRunAt, parseMonthDay, parseTime, parseWeekdays } = routines;

const CADENCES = {
  day: { unit: "day", every: 1 },
  week: { unit: "week", every: 1 },
  "2 weeks": { unit: "week", every: 2 },
  month: { unit: "month", every: 1 },
};
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const areaPath = (value) => text(value).replace(/^\/+|\/+$/g, "").replace(/\/{2,}/g, "/");
const person = (name) => name.trim().replace(/^@/, "").toLowerCase();

export function checkInOf(folder, properties, form) {
  if (text(properties.source) !== "check-in") return null;

  const every = text(properties.every);
  if (!Object.hasOwn(CADENCES, every)) return { problem: `"every: ${every}" isn't one of day, week, 2 weeks or month.` };
  const day = text(properties.on);
  let on = null;
  if (every === "month") {
    on = parseMonthDay(day || "1");
    if (on === null) return { problem: `"on: ${day}" isn't a day of the month.` };
  } else if (CADENCES[every].unit === "week") {
    const days = parseWeekdays(day || "Monday");
    if (days?.length !== 1) return { problem: `"on: ${day}" isn't a day of the week.` };
    on = days[0];
  }

  const time = text(properties.at) || "9:00 AM";
  const at = parseTime(time);
  if (!at) return { problem: `"at: ${time}" isn't a time. Write it like 9:00 AM.` };
  const timeZone = text(properties.timezone) || DEFAULT_ROUTINE_TIME_ZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
  } catch {
    return { problem: `"timezone: ${timeZone}" isn't a time zone. Write it like America/New_York.` };
  }
  const remind = text(properties.remind) || "1 day";
  if (remind !== "1 day" && remind !== "off") return { problem: `"remind: ${remind}" isn't 1 day or off.` };

  if (form?.error) return { problem: `Its questions can't be read: ${form.error}.` };
  if (!form?.config) return { problem: "It asks nothing yet: the note has no form block." };
  const { fields, id, responses, submit } = form.config;
  const standing = fields.find((field) => field.name === "standing");
  if (standing && (standing.type !== "select" || standing.options?.length !== 2 ||
      !standing.options.includes("Good") || !standing.options.includes("Slipping"))) {
    return { problem: 'The question "standing" has to be a select with the options Good and Slipping.' };
  }
  const areas = [...new Set(list(properties.areas, true).map(areaPath).filter(Boolean))];
  if (areas.length > 1 && !fields.some((field) => field.name === "area")) {
    return { problem: "It is about more than one area, so its form needs a field called area." };
  }
  const questions = fields.filter((field) => field.name !== "area").map((field) => ({ ...field, ask: field.ask ?? field.name }));
  return {
    checkIn: {
      folder,
      title: text(properties.title) || folder.slice(folder.lastIndexOf("/") + 1),
      areas,
      every,
      on,
      at,
      timeZone,
      asks: list(properties.asks, true),
      remind: remind !== "off",
      paused: ["true", "yes", "on", "y"].includes(text(properties.paused).toLowerCase()),
      formId: id,
      answersFrom: submit ?? "member",
      responses,
      questions,
    },
  };
}

export function roundAt({ every, on, at, timeZone, remind }, now) {
  const cadence = CADENCES[every];
  const settings = { at };
  if (cadence.unit === "week") settings.days = [on];
  if (cadence.unit === "month") settings.monthDay = on;

  // Start far enough back to include the opening even in a long month with a clock change.
  let opened = now - 33 * 86400000;
  let next = nextRunAt(cadence, settings, timeZone, opened);
  while (next !== null && next <= now) {
    opened = next;
    next = nextRunAt(cadence, settings, timeZone, opened);
  }
  const remindAt = remind && every !== "day" ? nextRunAt(CADENCES.day, { at }, timeZone, opened) : null;
  return { opened, remindAt, next };
}

export function answersOf({ areas, questions }, rows) {
  const answers = [];
  const soleArea = areas.length === 1 ? areas[0] : null;
  for (const { id, by, at: timestamp, values } of rows) {
    const at = Date.parse(timestamp);
    const area = areaPath(values.area) || soleArea;
    if (!Number.isFinite(at) || !areas.includes(area)) continue;

    let standing = null;
    let words = "";
    let wordsFrom = null;
    const rest = [];
    for (const { name, ask, type } of questions) {
      const value = text(values[name]);
      if (!value) continue;
      if (name === "standing") {
        if (value === "Good" || value === "Slipping") standing = value;
      } else if (!words && (type === "text" || type === "line")) {
        words = value;
        wordsFrom = name;
      } else {
        rest.push({ ask, value });
      }
    }
    answers.push({ id, by, at, area, standing, words, wordsFrom, rest });
  }
  return answers.sort((a, b) => a.at - b.at);
}

export function stillToAnswer(checkIn, answers, who, now) {
  if (checkIn.paused) return [];
  const { opened } = roundAt(checkIn, now);
  const handle = person(who);
  const answered = new Set();
  for (const { by, at, area } of answers) {
    if (at >= opened && at <= now && person(by) === handle) answered.add(area);
  }
  return checkIn.areas.filter((area) => !answered.has(area));
}

export function isAsked({ asks }, who, others, madeBy) {
  const handle = person(who);
  if (!asks.length) return madeBy !== null && person(madeBy) === handle;
  return asks.some((name) => {
    if (name.startsWith("@")) return person(name) === handle;
    const role = name.toLowerCase();
    return role === "everyone" || others.some((other) => other.trim().toLowerCase() === role);
  });
}

function clock({ hour, minute }) {
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

function monthDay(on) {
  if (on === -1) return "last day";
  const suffix = on >= 11 && on <= 13 ? "th" : ["th", "st", "nd", "rd"][on % 10] || "th";
  return `${on}${suffix}`;
}

export function whenWords({ every, on, at }) {
  if (every === "month") return `The ${monthDay(on)} of every month at ${clock(at)}`;
  if (every === "day") return `Every day at ${clock(at)}`;
  return `Every ${every === "2 weeks" ? "other " : ""}${WEEKDAYS[on]} at ${clock(at)}`;
}

export function whenChanges({ every, on, at }) {
  let day = null;
  if (every === "month") day = on === -1 ? "last" : String(on);
  else if (every !== "day") day = WEEKDAYS[on];
  return [["every", every], ["on", day], ["at", clock(at)]];
}
