/**
 * Routines: notes that run on a schedule.
 *
 * A routine is one Markdown note at `tex/routines/<how-often>/<name>.md`, or
 * at `routines/<how-often>/<name>.md`, where routines lived before Tex had a
 * folder of its own (the owner, 2026-10-14: both run, nothing is moved). The
 * folder says how often it runs, the body says what to do in plain words, and a
 * few optional front matter lines fine-tune it. Adding the file starts it,
 * deleting it stops it, and moving it to another folder changes how often it
 * runs. Decided by the owner, 2026-10-07; see `docs/decisions/routines.md`.
 *
 * This file is the one reading of that format. The gateway, the control plane
 * and the app all import it, so "when does this run" has one answer. It is
 * CommonJS for the same reason as `storageLayout.cjs`: the gateway is plain
 * JavaScript and cannot import this package's TypeScript.
 *
 * Nothing here reads a clock or a bucket. Every function takes what it needs.
 */

/** Where routines lived first. Still read, and its notes run exactly as before. */
const ROUTINES_FOLDER = "routines/";

/** Where new routines and reminders go: Tex's own folder (the owner, 2026-10-14). */
const TEX_ROUTINES_FOLDER = "tex/routines/";

/**
 * Every routine root, the new one first. Neither is a prefix of the other, so
 * a path is under at most one of them.
 */
const ROUTINE_ROOTS = Object.freeze([TEX_ROUTINES_FOLDER, ROUTINES_FOLDER]);

/** The fastest a routine may run. Anything faster is refused, not rounded. */
const MIN_INTERVAL_MINUTES = 5;

/** Where a run's history is kept: Context's own space in the person's bucket. */
const ROUTINE_RUNS_PREFIX = ".context/agent/routines/";

/**
 * Each root's run-history prefix. The old root's is the key it always had,
 * byte for byte (a stable on-bucket format); the new root's is its own, so
 * `routines/daily/x.md` and `tex/routines/daily/x.md` never share a history.
 */
const ROUTINE_RUNS_PREFIXES = Object.freeze({
  [ROUTINES_FOLDER]: ROUTINE_RUNS_PREFIX,
  [TEX_ROUTINES_FOLDER]: ".context/agent/tex/routines/",
});

/** The routine root `path` starts with (`"tex/routines/"` or `"routines/"`), or null. */
function routineRootOf(path) {
  if (typeof path !== "string") return null;
  const lower = path.toLowerCase();
  for (const root of ROUTINE_ROOTS) {
    if (lower.slice(0, root.length) === root) return root;
  }
  return null;
}

/**
 * Whether a change at `path` can change which routines exist: a routine root,
 * anything under one (scheduled or not), or a folder a root sits in (`tex`,
 * whose move or deletion takes `tex/routines/` with it). What a write is
 * reported for, and what makes the control plane re-read the roots. A note
 * beside the root, like `tex/about.md`, is not one.
 */
function isRoutinePath(path) {
  if (typeof path !== "string") return false;
  const normalized = path.replace(/^\/+|\/+$/g, "").toLowerCase();
  if (normalized === "") return false;
  return ROUTINE_ROOTS.some((root) => normalized.startsWith(root) || root.startsWith(`${normalized}/`));
}

/**
 * A group chat's routines live in its home, `tex/groups/<words>/routines/`, as a person's live in `tex/routines/`
 * (the owner, 2026-11-02; `docs/decisions/texting-assistant/chat-routines.md`). `{ words, routinePath }` for a path
 * at or under a home's routines folder, `routinePath` the same path under `tex/routines/` so every rule a routine's
 * path carries reads it as one; null for anything else.
 */
const HOME_ROUTINES = /^tex\/groups\/([a-z][a-z0-9-]{0,62})\/routines(?:\/(.*))?$/;

function homeRoutineOf(path) {
  if (typeof path !== "string") return null;
  const match = HOME_ROUTINES.exec(path.replace(/^\/+|\/+$/g, "").toLowerCase());
  if (!match) return null;
  return { words: match[1], routinePath: match[2] === undefined ? TEX_ROUTINES_FOLDER.slice(0, -1) : `${TEX_ROUTINES_FOLDER}${match[2]}` };
}

/** Whether a change at `path` can change a chat's routines: its home's routines folder or anything under it. */
function isHomeRoutinePath(path) {
  return homeRoutineOf(path) !== null;
}

/** When a daily-or-slower routine runs if its file names no time. */
const DEFAULT_AT = Object.freeze({ hour: 8, minute: 0 });

const UNITS = Object.freeze(["minute", "hour", "day", "week", "month", "once"]);

const NAMED_FOLDERS = Object.freeze({
  hourly: { unit: "hour", every: 1 },
  daily: { unit: "day", every: 1 },
  weekly: { unit: "week", every: 1 },
  biweekly: { unit: "week", every: 2 },
  "bi-weekly": { unit: "week", every: 2 },
  fortnightly: { unit: "week", every: 2 },
  monthly: { unit: "month", every: 1 },
  quarterly: { unit: "month", every: 3 },
  yearly: { unit: "month", every: 12 },
  // A reminder: runs once, at the date and time its file names, then marks
  // itself `done:` (the owner, 2026-10-14).
  once: { unit: "once", every: 1 },
});

const WEEKDAYS = Object.freeze(["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"]);

/**
 * How often a folder name means, or null when it means nothing.
 * `every-5-minutes`, `every-3-hours`, `every-2-weeks`, `every-day`, `hourly`…
 */
function cadenceFromFolder(folder) {
  const name = String(folder).trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(NAMED_FOLDERS, name)) return { ...NAMED_FOLDERS[name] };
  const match = /^every-(?:(\d{1,3})-)?(minute|hour|day|week|month)s?$/.exec(name);
  if (!match) return null;
  const every = match[1] === undefined ? 1 : Number(match[1]);
  if (!Number.isInteger(every) || every < 1) return null;
  const unit = match[2];
  if (unit === "minute" && every < MIN_INTERVAL_MINUTES) return null;
  return { unit, every };
}

/**
 * Whether `path` is a routine, and how often it runs.
 *
 * - `{ kind: "routine", cadence, folder, name }` for
 *   `tex/routines/<folder>/<name>.md` or `routines/<folder>/<name>.md` whose
 *   folder means a schedule.
 * - `{ kind: "unscheduled", reason }` for a note under either root that will
 *   never run, with the reason in words a person can act on.
 * - `null` for anything outside both.
 */
function routineFromPath(path) {
  const root = routineRootOf(path);
  if (root === null) return null;
  if (!/\.md$/i.test(path)) return null;
  const rest = path.slice(root.length).split("/");
  if (rest.length === 1) {
    return {
      kind: "unscheduled",
      reason: `Put it in a folder that says how often, like ${root}daily/.`,
    };
  }
  if (rest.length > 2) {
    return {
      kind: "unscheduled",
      reason: `Only notes directly inside ${root}${rest[0]}/ run.`,
    };
  }
  const cadence = cadenceFromFolder(rest[0]);
  if (!cadence) {
    const tooFast = /^every-(\d+)-minutes?$/i.exec(rest[0]);
    return {
      kind: "unscheduled",
      reason: tooFast
        ? `The fastest a routine can run is every ${MIN_INTERVAL_MINUTES} minutes.`
        : `"${rest[0]}" isn't a schedule. Use hourly, daily, weekly, monthly or a name like every-3-hours.`,
    };
  }
  return { kind: "routine", cadence, folder: rest[0], name: rest[1].replace(/\.md$/i, "") };
}

/** The `key: value` lines of a note's leading front matter, keys lower-cased. */
function frontMatter(text) {
  const out = {};
  if (typeof text !== "string") return out;
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (lines[0] === undefined || lines[0].trim() !== "---") return out;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "---" || line.trim() === "...") return out;
    const match = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (!match) continue;
    out[match[1].toLowerCase()] = unquote(match[2].trim());
  }
  // No closing line: it was never front matter.
  return {};
}

function unquote(value) {
  const m = /^(["'])(.*)\1$/.exec(value);
  return m ? m[2] : value;
}

/** `7:30 am`, `7am`, `19:00`, `noon`, `midnight` → `{ hour, minute }`, or null. */
function parseTime(value) {
  const text = String(value).trim().toLowerCase().replace(/\./g, "");
  if (text === "noon") return { hour: 12, minute: 0 };
  if (text === "midnight") return { hour: 0, minute: 0 };
  const match = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(text);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = match[2] === undefined ? 0 : Number(match[2]);
  const half = match[3];
  if (minute > 59) return null;
  if (half) {
    if (hour < 1 || hour > 12) return null;
    if (half === "am") hour = hour === 12 ? 0 : hour;
    else hour = hour === 12 ? 12 : hour + 12;
  } else if (match[2] === undefined) {
    // A bare "7" is ambiguous between a time and a minute; ask for words.
    return null;
  }
  if (hour > 23) return null;
  return { hour, minute };
}

/** `weekdays`, `weekends`, `friday`, `mon, wed`, `every day` → sorted day numbers (0 = Sunday). */
function parseWeekdays(value) {
  const text = String(value).trim().toLowerCase();
  if (text === "weekdays" || text === "weekday") return [1, 2, 3, 4, 5];
  if (text === "weekends" || text === "weekend") return [0, 6];
  if (text === "every day" || text === "everyday" || text === "daily") return [0, 1, 2, 3, 4, 5, 6];
  const days = new Set();
  for (const raw of text.split(/\s*(?:,|\band\b|&)\s*/)) {
    const word = raw.trim().replace(/s$/, "");
    if (word === "") continue;
    const index = WEEKDAYS.findIndex((day) => day === word || (word.length >= 3 && day.startsWith(word)));
    if (index === -1) return null;
    days.add(index);
  }
  return days.size === 0 ? null : [...days].sort((a, b) => a - b);
}

/** `2026-10-15` → `{ year, month, day }`, or null for anything else or a date that does not exist. */
function parseDate(value) {
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(value).trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

/**
 * A one-off's `at:`: a date with an optional time, `2026-10-15 9:00 am` or
 * `2026-10-15`. `{ date, time }`, with `time` null when none was written, or
 * null when it isn't a date.
 */
function parseDateTime(value) {
  const match = /^(\S+)(?:\s+(.+))?$/.exec(String(value).trim());
  if (!match) return null;
  const date = parseDate(match[1]);
  if (!date) return null;
  if (match[2] === undefined) return { date, time: null };
  const time = parseTime(match[2]);
  return time ? { date, time } : null;
}

/** `1`, `1st`, `15th`, `last` → a day of the month (`-1` for the last), or null. */
function parseMonthDay(value) {
  const text = String(value).trim().toLowerCase().replace(/^the\s+/, "");
  if (text === "last" || text === "last day") return -1;
  const match = /^(\d{1,2})(?:st|nd|rd|th)?$/.exec(text);
  if (!match) return null;
  const day = Number(match[1]);
  return day >= 1 && day <= 31 ? day : null;
}

function isTimeZone(value) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** A chat routine's `chat:` id: the first 16 hex of the chat's key (`chatRoutineId`). */
const CHAT_ID = /^[0-9a-f]{16}$/;

/** The `chat:` id of a group chat, from its 64-hex key. */
function chatRoutineId(groupKey) {
  return typeof groupKey === "string" && /^[0-9a-f]{64}$/.test(groupKey) ? groupKey.slice(0, 16) : null;
}

const YES = new Set(["yes", "true", "on", "y"]);
const NO = new Set(["no", "false", "off", "n", ""]);

/**
 * The optional lines of a routine note, read against its cadence.
 *
 * Returns `{ settings, problems }`. A line that is not understood is a problem
 * with a sentence saying how to fix it; it never silently becomes a default,
 * because a routine that quietly runs at the wrong time is worse than one that
 * says it can't read its own time.
 */
function routineSettings(text, cadence) {
  const fields = frontMatter(text);
  const problems = [];
  const settings = {
    at: null,
    days: null,
    monthDay: null,
    send: "text",
    to: [],
    chat: null,
    wake: null,
    until: null,
    paused: false,
    timeZone: null,
    date: null,
    done: null,
  };
  const once = cadence && cadence.unit === "once";

  if (once) {
    // A one-off says when in one line, `at: 2026-10-15 9:00 am`, or as a
    // day and a time, `on: 2026-10-15` with `at: 9:00 am`.
    const atDate = fields.at === undefined ? null : parseDateTime(fields.at);
    if (atDate) {
      settings.date = atDate.date;
      settings.at = atDate.time;
    } else if (fields.at !== undefined && fields.at !== "") {
      const at = parseTime(fields.at);
      if (at) settings.at = at;
      else problems.push(`"at: ${fields.at}" isn't a date and time. Write it like 2026-10-15 9:00 am.`);
    }
    if (fields.on !== undefined && fields.on !== "") {
      const date = parseDate(fields.on);
      if (date && settings.date === null) settings.date = date;
      else if (!date) problems.push(`"on: ${fields.on}" isn't a date. Write it like 2026-10-15.`);
    }
    if (settings.date === null && !problems.length) {
      problems.push("A one-off needs a date. Write it like at: 2026-10-15 9:00 am.");
    }
  } else if (fields.at !== undefined && fields.at !== "") {
    const at = parseTime(fields.at);
    if (at) settings.at = at;
    else problems.push(`"at: ${fields.at}" isn't a time. Write it like 7:30 am or 19:00.`);
  }
  if (!once && fields.on !== undefined && fields.on !== "") {
    if (cadence && cadence.unit === "month") {
      const day = parseMonthDay(fields.on);
      if (day !== null) settings.monthDay = day;
      else problems.push(`"on: ${fields.on}" isn't a day of the month. Write it like 1st, 15 or last.`);
    } else if (cadence && cadence.unit === "minute") {
      problems.push(`"on:" doesn't apply to a routine that runs every few minutes.`);
    } else {
      const days = parseWeekdays(fields.on);
      if (days) settings.days = days;
      else problems.push(`"on: ${fields.on}" isn't a day. Write it like friday, weekdays or mon, wed.`);
    }
  }
  if (fields.send !== undefined && fields.send !== "") {
    const send = fields.send.toLowerCase();
    if (send === "text" || send === "note" || send === "both") settings.send = send;
    else problems.push(`"send: ${fields.send}" should be text, note or both.`);
  }
  if (fields.to !== undefined && fields.to !== "") {
    const handles = fields.to
      .replace(/^\[|\]$/g, "")
      .split(/[\s,]+/)
      .filter(Boolean)
      .map((handle) => handle.replace(/^@/, "").toLowerCase());
    if (handles.every((handle) => /^[a-z0-9][a-z0-9_-]{0,38}$/.test(handle))) settings.to = handles;
    else problems.push(`"to: ${fields.to}" should list people as @handles.`);
  }
  // `chat:` names the group chat a shared workspace's routine answers into
  // (`docs/decisions/texting-assistant/chat-routines.md`): the id Tex writes there.
  if (fields.chat !== undefined && fields.chat !== "") {
    const chat = fields.chat.trim().toLowerCase();
    if (CHAT_ID.test(chat)) settings.chat = chat;
    else problems.push(`"chat: ${fields.chat}" isn't a chat. Ask Tex in the chat to set the routine up.`);
  }
  // `wake: new mail` also runs a chat routine soon after new mail reaches a
  // mailbox shared with its chat (`docs/decisions/texting-assistant/chat-mail.md`).
  if (fields.wake !== undefined && fields.wake !== "") {
    if (/^new (?:mail|email)$/i.test(fields.wake.trim())) settings.wake = "mail";
    else problems.push(`"wake: ${fields.wake}" isn't something a routine can wake on. Use "wake: new mail".`);
  }
  if (fields.until !== undefined && fields.until !== "") settings.until = fields.until;
  if (fields.paused !== undefined) {
    const paused = fields.paused.toLowerCase();
    if (YES.has(paused)) settings.paused = true;
    else if (!NO.has(paused)) problems.push(`"paused: ${fields.paused}" should be yes or no.`);
  }
  // `done:` is the time a one-off ran, written by the gateway: it never runs again.
  if (fields.done !== undefined && fields.done !== "") {
    settings.done = fields.done;
    settings.paused = true;
  }
  const zone = fields.timezone ?? fields["time-zone"] ?? fields.tz;
  if (zone !== undefined && zone !== "") {
    if (isTimeZone(zone)) settings.timeZone = zone;
    else problems.push(`"timezone: ${zone}" isn't a time zone. Write it like America/New_York.`);
  }
  if (cadence && cadence.unit === "minute" && settings.at) {
    problems.push(`"at:" doesn't apply to a routine that runs every few minutes.`);
    settings.at = null;
  }
  return { settings, problems };
}

// ── Time ────────────────────────────────────────────────────────────────────

const partsFormatters = new Map();

function formatterFor(timeZone) {
  let formatter = partsFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    partsFormatters.set(timeZone, formatter);
  }
  return formatter;
}

/** The wall clock in `timeZone` at instant `ms`. */
function wallClock(ms, timeZone) {
  const parts = {};
  for (const part of formatterFor(timeZone).formatToParts(new Date(ms))) parts[part.type] = part.value;
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  return {
    year,
    month,
    day,
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(),
  };
}

function offsetAt(ms, timeZone) {
  const w = wallClock(ms, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);
  return asUtc - Math.floor(ms / 60000) * 60000;
}

/**
 * The instant a wall-clock time happens in `timeZone`. A time skipped by a
 * daylight-saving jump lands just after the jump.
 */
function instantOf(year, month, day, hour, minute, timeZone) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  let instant = guess - offsetAt(guess, timeZone);
  const second = guess - offsetAt(instant, timeZone);
  if (second !== instant) instant = Math.max(instant, second);
  return instant;
}

const DAY_MS = 86400000;

/** Whole days from 1970-01-01 to a civil date. */
function dayNumber(year, month, day) {
  return Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * When a routine next runs, strictly after `afterMs`, or null if never.
 *
 * Intervals of more than one unit count from a fixed epoch, never from when
 * the file was written, so the answer does not change when a file is re-saved:
 * - every N minutes: minute marks divisible by N since 1970 (UTC);
 * - every N hours: local hours divisible by N, at the `at` minute (default :00);
 * - every N days: local days since 1970 divisible by N;
 * - every N weeks: weeks since Monday 1970-01-05 divisible by N;
 * - every N months: months since January 1970 divisible by N.
 */
function nextRunAt(cadence, settings, timeZone, afterMs) {
  if (!cadence || !UNITS.includes(cadence.unit)) return null;
  const every = cadence.every || 1;
  const zone = (settings && settings.timeZone) || timeZone || "UTC";
  const at = (settings && settings.at) || DEFAULT_AT;
  const days = settings && settings.days;

  if (cadence.unit === "once") {
    const date = settings && settings.date;
    if (!date) return null;
    const instant = instantOf(date.year, date.month, date.day, at.hour, at.minute, zone);
    return instant > afterMs ? instant : null;
  }

  if (cadence.unit === "minute") {
    const step = every * 60000;
    return Math.floor(afterMs / step) * step + step;
  }

  if (cadence.unit === "hour") {
    const minute = settings && settings.at ? settings.at.minute : 0;
    const start = Math.floor(afterMs / 3600000) * 3600000 - 3600000;
    for (let i = 0; i < 24 * 8 * every + 48; i++) {
      const w = wallClock(start + i * 3600000, zone);
      if (w.hour % every !== 0) continue;
      if (days && !days.includes(w.weekday)) continue;
      const candidate = instantOf(w.year, w.month, w.day, w.hour, minute, zone);
      if (candidate > afterMs) return candidate;
    }
    return null;
  }

  const today = wallClock(afterMs, zone);
  const first = dayNumber(today.year, today.month, today.day) - 1;
  const horizon = cadence.unit === "month" ? 31 * 13 * every : 8 * 7 * every + 8;
  for (let i = 0; i < horizon; i++) {
    const date = new Date((first + i) * DAY_MS);
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    const day = date.getUTCDate();
    const weekday = date.getUTCDay();
    const n = first + i;

    if (cadence.unit === "day") {
      if (n % every !== 0) continue;
      if (days && !days.includes(weekday)) continue;
    } else if (cadence.unit === "week") {
      const wanted = days || [1];
      if (!wanted.includes(weekday)) continue;
      // 1970-01-05 was a Monday: day number 4.
      const week = Math.floor((n - 4) / 7);
      if (((week % every) + every) % every !== 0) continue;
    } else if (cadence.unit === "month") {
      const monthIndex = (year - 1970) * 12 + (month - 1);
      if (monthIndex % every !== 0) continue;
      const wantedDay = settings && settings.monthDay !== null && settings.monthDay !== undefined ? settings.monthDay : 1;
      const last = daysInMonth(year, month);
      const target = wantedDay === -1 ? last : Math.min(wantedDay, last);
      if (day !== target) continue;
    }
    const candidate = instantOf(year, month, day, at.hour, at.minute, zone);
    if (candidate > afterMs) return candidate;
  }
  return null;
}

// ── Words ───────────────────────────────────────────────────────────────────

function clock(at) {
  const hour = at.hour % 12 === 0 ? 12 : at.hour % 12;
  const minute = at.minute === 0 ? "" : `:${String(at.minute).padStart(2, "0")}`;
  return `${hour}${minute} ${at.hour < 12 ? "am" : "pm"}`;
}

function dayList(days) {
  const key = days.join(",");
  if (key === "1,2,3,4,5") return "weekdays";
  if (key === "0,6") return "weekends";
  if (key === "0,1,2,3,4,5,6") return "every day";
  const names = days.map((d) => WEEKDAYS[d][0].toUpperCase() + WEEKDAYS[d].slice(1, 3));
  return names.length === 1 ? `${WEEKDAYS[days[0]][0].toUpperCase()}${WEEKDAYS[days[0]].slice(1)}s` : names.join(", ");
}

function ordinal(n) {
  if (n === -1) return "last day";
  const rem = n % 100;
  if (rem >= 11 && rem <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] || "th"}`;
}

/** "Every day at 7:30 am", "Weekdays at 9 am", "Every 5 minutes", "Fridays at 4 pm". */
function describeSchedule(cadence, settings) {
  const at = (settings && settings.at) || DEFAULT_AT;
  const days = settings && settings.days;
  const every = cadence.every || 1;
  switch (cadence.unit) {
    case "once": {
      const date = settings && settings.date;
      if (!date) return "Once, when it has a date";
      const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const day = `${months[date.month - 1]} ${date.day}, ${date.year}`;
      return `${settings.done ? "Ran once" : "Once"} on ${day} at ${clock(at)}`;
    }
    case "minute":
      return `Every ${every} minutes`;
    case "hour": {
      const base = every === 1 ? "Every hour" : `Every ${every} hours`;
      const minute = settings && settings.at ? settings.at.minute : 0;
      const tail = minute === 0 ? "" : ` at :${String(minute).padStart(2, "0")}`;
      return `${base}${tail}${days ? `, ${dayList(days)}` : ""}`;
    }
    case "day":
      if (every === 1) {
        if (days && days.length < 7) {
          const words = dayList(days);
          return `${words[0].toUpperCase()}${words.slice(1)} at ${clock(at)}`;
        }
        return `Every day at ${clock(at)}`;
      }
      return `Every ${every} days at ${clock(at)}`;
    case "week": {
      const words = dayList(days || [1]);
      const lead = every === 1 ? `${words[0].toUpperCase()}${words.slice(1)}` : `Every ${every} weeks on ${words}`;
      return `${lead} at ${clock(at)}`;
    }
    case "month": {
      const day = settings && settings.monthDay !== null && settings.monthDay !== undefined ? settings.monthDay : 1;
      const lead = every === 1 ? "Monthly" : every === 12 ? "Yearly" : `Every ${every} months`;
      return `${lead} on the ${ordinal(day)} at ${clock(at)}`;
    }
    default:
      return "";
  }
}

/**
 * The run history file for a routine at `path`, under its own root's prefix so
 * the two roots never share one.
 */
function routineRunsKey(path) {
  const root = routineRootOf(path) || ROUTINES_FOLDER;
  return `${ROUTINE_RUNS_PREFIXES[root]}${path.slice(root.length).replace(/\.md$/i, "")}.json`;
}

/** The routines' default zone when an account has none (Convex `DEFAULT_ROUTINE_TIME_ZONE`). */
const DEFAULT_ROUTINE_TIME_ZONE = "America/New_York";

module.exports = {
  DEFAULT_ROUTINE_TIME_ZONE,
  ROUTINES_FOLDER,
  TEX_ROUTINES_FOLDER,
  ROUTINE_ROOTS,
  ROUTINE_RUNS_PREFIX,
  ROUTINE_RUNS_PREFIXES,
  MIN_INTERVAL_MINUTES,
  DEFAULT_AT,
  cadenceFromFolder,
  routineFromPath,
  routineRootOf,
  isRoutinePath,
  homeRoutineOf,
  isHomeRoutinePath,
  frontMatter,
  parseTime,
  parseWeekdays,
  parseMonthDay,
  parseDate,
  parseDateTime,
  routineSettings,
  chatRoutineId,
  nextRunAt,
  describeSchedule,
  routineRunsKey,
  wallClock,
};
