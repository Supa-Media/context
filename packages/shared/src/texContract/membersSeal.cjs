/**
 * WHAT A GROUP CHAT'S PEOPLE MAY READ OF ITS HISTORY OUTSIDE A TURN: nothing said while someone in the chat now was
 * away from it, unless a member who was there released it to them, and never a plain hash of anyone's number.
 *
 * The chat's members log is kept by Tex's texting Worker in the chat's own object, as keyed ids and times only, and
 * mirrored into the chat's ledger as `members` steps: one snapshot `{snap, part, of, started, members: {w: spans},
 * releases}` split into parts. A turn reads the chat under its own seal; every other reader of a group chat's ledger
 * (its history and conversations files, the Tex page, a person's Download as folders, the Lab) reads it through
 * this one, with no asker: a text is shown only when everyone here now was here when it was said, or was released
 * it. Decided by the owner's security review, 2026-11-30.
 *
 * - A chat whose ledger holds no `members` step has no log, and reads as before.
 * - A `members` step that can't be read as a whole snapshot, or a snapshot read that fails, seals everything but the
 *   log's own steps (fail closed).
 * - A day summary is sealed when any sealed time falls within a day either side of its day; a thread when any of its
 *   texts, or its start, is sealed, and then every one of its entries is.
 * - Every entry kept loses `from.who` and `people`: plain hashes of numbers, never shown outside a turn.
 *
 * Pure, with no imports: the gateway's object (synchronously) and its Workers (over the wire) read it alike.
 */

const MEMBERS_STEP = "members";
const RELEASE_STEP = "release";
const MEMBER_ID = /^[0-9a-f]{32}$/;
const RELEASE_ID = /^r[0-9a-z]{8,32}$/;
const MAX_SPANS = 64;
const DAY_MS = 86_400_000;
const DAY_ID = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_IN_ID = /^\D*(\d{13})/;

/** The read that finds a chat's newest snapshot: its `members` steps, newest first. */
const MEMBERS_SNAPSHOT_READ = Object.freeze({ kinds: ["step"], steps: [MEMBERS_STEP], before: Number.MAX_SAFE_INTEGER, limit: 200 });

const finite = (value) => typeof value === "number" && Number.isFinite(value);
const endOf = (value) => (value === null ? null : finite(value) ? value : undefined);

function spansOf(value) {
  if (!Array.isArray(value) || value.length > MAX_SPANS) return null;
  const spans = [];
  for (const span of value) {
    if (!Array.isArray(span) || span.length !== 2) return null;
    const [from, to] = [endOf(span[0]), endOf(span[1])];
    if (from === undefined || to === undefined || (from !== null && to !== null && from >= to)) return null;
    spans.push([from, to]);
  }
  return spans;
}

function releaseOf(value) {
  if (value === null || typeof value !== "object") return null;
  const spans = spansOf(value.spans);
  if (typeof value.id !== "string" || !RELEASE_ID.test(value.id) || !MEMBER_ID.test(String(value.by)) || !MEMBER_ID.test(String(value.to)) || spans === null || !finite(value.at)) return null;
  return { to: value.to, spans, stopped: finite(value.stopped) ? value.stopped : null };
}

const isLogStep = (entry) => entry?.kind === "step" && (entry.step === MEMBERS_STEP || entry.step === RELEASE_STEP);

/**
 * The newest whole snapshot in `entries` (a chat's `members` steps, any order): `{started, members: Map<w, spans>,
 * releases}`, `null` when there is no `members` step at all, or `{broken: true}` when there is one but no whole,
 * readable snapshot.
 */
function membersSnapshot(entries) {
  const parts = new Map();
  let seen = false;
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (entry?.kind !== "step" || entry.step !== MEMBERS_STEP) continue;
    seen = true;
    const out = entry.output;
    if (out === null || typeof out !== "object" || typeof out.snap !== "string" || !Number.isSafeInteger(out.part) || !Number.isSafeInteger(out.of) || out.of < 1 || out.part < 0 || out.part >= out.of) continue;
    const held = parts.get(out.snap) ?? { at: 0, of: out.of, got: new Map() };
    held.got.set(out.part, out);
    held.at = Math.max(held.at, finite(entry.at) ? entry.at : 0);
    parts.set(out.snap, held);
  }
  if (!seen) return null;
  const whole = [...parts.values()].filter((held) => held.got.size === held.of).sort((a, b) => b.at - a.at);
  if (whole.length === 0) return { broken: true };
  const members = new Map();
  const releases = [];
  let started = null;
  for (const out of whole[0].got.values()) {
    if (finite(out.started)) started = out.started;
    for (const [w, raw] of Object.entries(out.members ?? {})) {
      const spans = spansOf(raw);
      if (!MEMBER_ID.test(w) || spans === null) return { broken: true };
      members.set(w, spans);
    }
    for (const raw of Array.isArray(out.releases) ? out.releases : []) {
      const release = releaseOf(raw);
      if (release !== null) releases.push(release);
    }
  }
  return started === null || members.size === 0 ? { broken: true } : { started, members, releases };
}

/** `[from, to)` windows (null open) not covered by `spans`, from the beginning of time to the end. */
function gapsOf(spans) {
  const sorted = spans.map(([from, to]) => [from ?? -Infinity, to ?? Infinity]).sort((a, b) => a[0] - b[0]);
  const gaps = [];
  let cursor = -Infinity;
  for (const [from, to] of sorted) {
    if (from > cursor) gaps.push([cursor, from]);
    cursor = Math.max(cursor, to);
  }
  if (cursor < Infinity) gaps.push([cursor, Infinity]);
  return gaps;
}

/** `windows` with `spans` taken out. */
function without(windows, spans) {
  let out = windows;
  for (const [rawFrom, rawTo] of spans) {
    const [from, to] = [rawFrom ?? -Infinity, rawTo ?? Infinity];
    out = out.flatMap(([a, b]) => (to <= a || from >= b ? [[a, b]] : [...(a < from ? [[a, from]] : []), ...(to < b ? [[to, b]] : [])]));
  }
  return out;
}

/**
 * The seal a group chat's history is read under, from its `members` steps (`MEMBERS_SNAPSHOT_READ`), or null when it
 * keeps no log. `{sealedAt(at), sealedEntry(entry), broken}`: the windows when someone here now was away, less what a
 * member released to them and has not stopped.
 */
function roomSealOf(snapshotEntries) {
  const snapshot = membersSnapshot(snapshotEntries);
  if (snapshot === null) return null;
  if (snapshot.broken) return brokenSeal();
  const windows = [];
  for (const [w, spans] of snapshot.members) {
    // Only someone here now: a member who left reads nothing here.
    if (!spans.some(([, to]) => to === null)) continue;
    const released = snapshot.releases.filter((release) => release.to === w && release.stopped === null).flatMap((release) => release.spans);
    windows.push(...without(gapsOf(spans), released).filter(([from, to]) => from < to));
  }
  const sealedAt = (at) => !finite(at) || windows.some(([from, to]) => at >= from && at < to);
  const overlaps = (lo, hi) => windows.some(([from, to]) => from < hi && to > lo);
  const sealedEntry = (entry) => {
    if (isLogStep(entry)) return false;
    if (entry?.kind === "day") {
      const day = typeof entry.day === "string" ? DAY_ID.exec(entry.day) : null;
      if (day === null) return true;
      const midnight = Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
      // A day is in its chat's own time zone: a day either side of UTC covers every one.
      return !finite(midnight) || overlaps(midnight - DAY_MS, midnight + 2 * DAY_MS);
    }
    if (Array.isArray(entry?.texts) && entry.texts.some((id) => sealedAt(timeOfId(id)))) return true;
    return sealedAt(entry?.at);
  };
  return { broken: false, sealedAt, sealedEntry, windows: windows.length };
}

function brokenSeal() {
  return { broken: true, sealedAt: () => true, sealedEntry: (entry) => !isLogStep(entry), windows: 1 };
}

/** The time a text's id carries (its first 13 digits), or NaN. */
function timeOfId(id) {
  const found = TIME_IN_ID.exec(String(id ?? ""));
  return found === null ? Number.NaN : Number(found[1]);
}

/** An entry as a reader outside a turn may see it: no plain hash of anyone's number. */
function shownEntry(entry) {
  if (entry === null || typeof entry !== "object") return entry;
  const { people: _people, ...rest } = entry;
  if (rest.from && typeof rest.from === "object" && "who" in rest.from) {
    const { who: _who, ...from } = rest.from;
    rest.from = from;
  }
  return rest;
}

/**
 * `answer` (a ledger read's `{entries, ...}`) as a reader outside a turn may see it, under `seal` (`roomSealOf`, null
 * for a chat with no log): sealed entries left out and counted in `sealed`, every kept entry without plain hashes.
 * `threadIds`, for a chat's threads ledger: the threads sealed whole (`sealedThreadIds`).
 */
function sealedAnswer(answer, seal, { threadIds = null } = {}) {
  const entries = Array.isArray(answer?.entries) ? answer.entries : [];
  const kept = [];
  let sealed = 0;
  for (const entry of entries) {
    const out = seal !== null && (seal.sealedEntry(entry) || (threadIds !== null && typeof entry?.thread === "string" && threadIds.has(entry.thread)));
    if (out) sealed += 1;
    else kept.push(shownEntry(entry));
  }
  return { ...(answer && typeof answer === "object" ? answer : {}), entries: kept, ...(seal !== null ? { sealed } : {}) };
}

/** Of a threads ledger's entries (all of them, any order), the thread ids sealed whole: any entry of theirs sealed. */
function sealedThreadIds(threadEntries, seal) {
  const ids = new Set();
  if (seal === null) return ids;
  for (const entry of Array.isArray(threadEntries) ? threadEntries : []) {
    if (entry?.kind !== "thread" || typeof entry.thread !== "string") continue;
    if (seal.broken || seal.sealedEntry(entry)) ids.add(entry.thread);
  }
  return ids;
}

module.exports = { MEMBERS_STEP, RELEASE_STEP, MEMBERS_SNAPSHOT_READ, membersSnapshot, roomSealOf, brokenSeal, sealedAnswer, sealedThreadIds, shownEntry, timeOfId };
