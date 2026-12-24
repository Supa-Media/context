/**
 * The `setting` switches Tex changes by text (Tex's code; Dev2, 2026-11-12,
 * `docs/decisions/texting-assistant/settings-by-text.md`), read and set through one door, `call(name, args)`, an MCP
 * tool call as the person. Tex's `tex_setting_set` and the Tex page's Settings (`apps/mcp/src/http/texPage/serve.js`)
 * both use these setters, so a value the chat would refuse is refused on the page too, and both read the same notes.
 * What each switch is called and how a change is said stays with Tex (`SETTING_HANDLERS`).
 */

const { DREAMS_SETTINGS_PATH, HEARTBEAT_SETTINGS_PATH, HOUSEKEEPING_SETTINGS_PATH, frontSet, readCheckinSettings, readSwitches } = require("./settingsNotes.cjs");
const { ATTENTION_SETTINGS_PATH, TOLERANCES, readAttentionSettings } = require("./attention.cjs");
const { readQuietHours } = require("./quietHoursWindow.cjs");
const { CHECK_IN_TIMES_KEY, DEFAULT_CHECK_IN_TIMES, asksForDefault, readCheckInTimes, sayCheckInTimes } = require("./checkInTimes.cjs");

/** Read one note's front matter through the turn's own tool door, or null. */
async function readFront(dispatch, path) {
  try {
    const result = await dispatch("read_note", { path });
    if (result?.isError === true) return "";
    const all = (Array.isArray(result?.content) ? result.content : []).map((part) => part?.text ?? "").join("\n");
    const split = all.indexOf("\n\n");
    return split === -1 ? "" : all.slice(split + 2);
  } catch {
    return null;
  }
}

const onOff = (value) => (value === true || /^(on|yes|true)$/i.test(String(value ?? "").trim()) ? true : value === false || /^(off|no|false)$/i.test(String(value ?? "").trim()) ? false : null);

/** Whether a `quiet_hours` value turns them off. */
const quietOff = (value) => /^(off|none|no|clear)$/i.test(String(value ?? "").trim());

/**
 * Each `setting` switch's setter, by `texSettings.cjs` key: it reads `value` and changes one note's front matter, or
 * answers null when the value is not one it takes.
 */
const SETTING_SETTERS = Object.freeze({
  checkins: (call, value) => (onOff(value) === null ? null : frontSet(call, HEARTBEAT_SETTINGS_PATH, "paused", onOff(value) ? "no" : "yes")),
  checkin_times: (call, value) => {
    if (asksForDefault(value)) return frontSet(call, HEARTBEAT_SETTINGS_PATH, CHECK_IN_TIMES_KEY, null);
    const times = readCheckInTimes(value);
    return times === null ? null : frontSet(call, HEARTBEAT_SETTINGS_PATH, CHECK_IN_TIMES_KEY, sayCheckInTimes(times));
  },
  quiet_hours: (call, value) => {
    const words = String(value ?? "").trim();
    if (quietOff(words)) return frontSet(call, HEARTBEAT_SETTINGS_PATH, "quiet-hours", null);
    return readQuietHours(words) === null ? null : frontSet(call, HEARTBEAT_SETTINGS_PATH, "quiet-hours", words);
  },
  pings: async (call, value) => {
    const words = String(value ?? "").trim().toLowerCase().replace(/ only$/, "");
    if (words === "off") return frontSet(call, ATTENTION_SETTINGS_PATH, "paused", "yes");
    if (!TOLERANCES.includes(words)) return null;
    const paused = await frontSet(call, ATTENTION_SETTINGS_PATH, "paused", null);
    return paused?.ok === true ? frontSet(call, ATTENTION_SETTINGS_PATH, "tolerance", words) : paused;
  },
  overnight: (call, value) => (onOff(value) === null ? null : frontSet(call, DREAMS_SETTINGS_PATH, "paused", onOff(value) ? "no" : "yes")),
  tidy: (call, value) => (onOff(value) === null ? null : frontSet(call, HOUSEKEEPING_SETTINGS_PATH, "paused", onOff(value) ? "no" : "yes")),
});

/**
 * The `setting` switches as the app's settings page reads them (`/tex/page/list`, kind `settings`, the person's own
 * chat): the same notes `settingsSnapshot` reads for a text, so the page and the chat can't disagree. A note that is
 * missing reads as its default; one that can't be read is null, never guessed.
 */
async function readHabits(call) {
  const [checkins, switches, attention] = await Promise.all([
    readCheckinSettings(call).catch(() => null),
    readSwitches(call).catch(() => null),
    readFront(call, ATTENTION_SETTINGS_PATH),
  ]);
  const said = attention === null ? null : readAttentionSettings(attention);
  return {
    checkins: checkins === null ? null : !checkins.paused,
    checkinTimes: checkins === null ? null : sayCheckInTimes(checkins.times ?? DEFAULT_CHECK_IN_TIMES),
    quietHours: checkins === null ? null : (checkins.quietHours ?? ""),
    pings: said === null ? null : said.paused ? "off" : said.tolerance,
    overnight: switches === null ? null : switches.dreams,
    tidy: switches === null ? null : switches.housekeeping,
  };
}

/**
 * One `setting` switch changed from the app's settings page (`setting.set`): the setter a text uses, so a value the
 * chat would refuse is refused here too. `value` is a boolean for an on/off switch, or the words a text would send.
 */
async function settingSet(call, key, value) {
  const setter = typeof key === "string" && Object.hasOwn(SETTING_SETTERS, key) ? SETTING_SETTERS[key] : null;
  const words = typeof value === "boolean" ? (value ? "on" : "off") : typeof value === "string" && value.length <= 80 ? value : null;
  if (setter === null || words === null) return { ok: false, error: "invalid" };
  const done = await Promise.resolve(setter(call, words)).catch(() => ({ ok: false, error: "failed" }));
  if (done === null) return { ok: false, error: "invalid" };
  return done?.ok === true ? { ok: true } : { ok: false, error: done?.error ?? "failed" };
}

module.exports = { SETTING_SETTERS, onOff, quietOff, readFront, readHabits, settingSet };
