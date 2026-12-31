/**
 * Merging a legacy unconditional write to Tex's nudge record (`.context/agent/nudges.json`) into the record
 * already stored.
 *
 * Tex's Nudge used to write the whole record with no version (`tex_state` put without `ifVersion`), and builds
 * deployed before the conditional writers cannot be changed in the same instant. Rejecting their writes would stop
 * the Nudge for everyone until the paired Tex change shipped; accepting them as plain overwrites would let a stale
 * read erase an offer a newer writer just recorded.
 *
 * So an unconditional write is treated as a legacy writer that owns only the original Nudge fields: `v`, `firstAt`,
 * `texts`, `days`, `has`, `offers`. Everything else another writer added (the Claude offer's `claude` state, or any
 * later field) comes from the stored record and is never erased by the legacy write. The legacy fields themselves
 * merge without going backwards: a higher text count stays, days and used capabilities only grow, and an offer's
 * settled outcome is never replaced by a pending one and an offer is never dropped.
 *
 * The merge is only applied by the caller as a conditional write against the version it read, so a concurrent
 * write between the read and the merge makes the write conflict and the merge is retried.
 */

/** The record's key. */
export const NUDGE_RECORD_KEY = ".context/agent/nudges.json";

/** The fields a legacy (unversioned) Nudge writer owns. */
const LEGACY_FIELDS = new Set(["v", "firstAt", "texts", "days", "has", "offers"]);
/** Matches Tex's own caps (`nudges.js` `MAX_KEPT`, `MAX_DAYS`). */
const MAX_OFFERS = 60;
const MAX_DAYS = 60;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SETTLED = new Set(["taken", "declined", "ignored"]);

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** A JSON object from text, or null when the text is not one. */
export function parseNudgeRecord(text) {
  if (typeof text !== "string") return null;
  try {
    const value = JSON.parse(text);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

const validOffer = (offer) =>
  isObject(offer) && typeof offer.capability === "string" && offer.capability !== "" && Number.isFinite(offer.at);

/** Which of two offers for the same capability stays: settled beats pending, then the one seen more times, then stored. */
function chooseOffer(stored, incoming) {
  const storedSettled = SETTLED.has(stored.outcome);
  const incomingSettled = SETTLED.has(incoming.outcome);
  if (storedSettled) return stored;
  if (incomingSettled) return incoming;
  const storedSeen = Number.isFinite(stored.seen) ? stored.seen : 0;
  const incomingSeen = Number.isFinite(incoming.seen) ? incoming.seen : 0;
  return incomingSeen > storedSeen ? incoming : stored;
}

/** Never drops an offered capability; a newer stored entry wins unless the legacy entry is the only settled one. */
function mergeOffers(stored, incoming) {
  const merged = [];
  const position = new Map();
  const keep = (offer) => {
    if (!validOffer(offer)) return;
    if (!position.has(offer.capability)) {
      position.set(offer.capability, merged.length);
      merged.push(offer);
      return;
    }
    const at = position.get(offer.capability);
    merged[at] = chooseOffer(merged[at], offer);
  };
  for (const offer of Array.isArray(stored) ? stored : []) keep(offer);
  for (const offer of Array.isArray(incoming) ? incoming : []) keep(offer);
  return merged.slice(-MAX_OFFERS);
}

function mergeDays(stored, incoming) {
  const days = new Set();
  for (const list of [stored, incoming]) {
    if (!Array.isArray(list)) continue;
    for (const day of list) if (typeof day === "string" && DAY.test(day)) days.add(day);
  }
  return [...days].sort().slice(-MAX_DAYS);
}

function count(value) {
  return Number.isInteger(value) && value > 0 ? value : 0;
}

function mergeHas(stored, incoming) {
  const merged = new Map();
  for (const list of [stored, incoming]) {
    if (!isObject(list)) continue;
    for (const [name, at] of Object.entries(list)) {
      if (!Number.isFinite(at)) continue;
      const prior = merged.get(name);
      merged.set(name, prior === undefined ? at : Math.min(prior, at));
    }
  }
  return Object.fromEntries(merged);
}

/**
 * The stored record after a legacy `incoming` object is written. `currentText` is the text already stored, or null
 * when there is none; a stored record that is not a JSON object is replaced as legacy writers always did.
 */
export function mergeLegacyNudgeRecord(currentText, incoming) {
  const current = parseNudgeRecord(currentText);
  if (current === null) return JSON.stringify(incoming);
  const out = { ...incoming };
  // Fields a newer writer owns (the Claude offer's `claude`, or any later field) survive the legacy write.
  for (const [key, value] of Object.entries(current)) {
    if (!LEGACY_FIELDS.has(key)) out[key] = value;
  }
  const times = [current.firstAt, incoming.firstAt].filter(Number.isFinite);
  out.v = Number.isFinite(incoming.v) ? incoming.v : Number.isFinite(current.v) ? current.v : 1;
  out.firstAt = times.length > 0 ? Math.min(...times) : (incoming.firstAt ?? current.firstAt);
  out.texts = Math.max(count(current.texts), count(incoming.texts));
  out.days = mergeDays(current.days, incoming.days);
  out.has = mergeHas(current.has, incoming.has);
  out.offers = mergeOffers(current.offers, incoming.offers);
  return JSON.stringify(out);
}
