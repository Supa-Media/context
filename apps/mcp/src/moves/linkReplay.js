/**
 * What a path link in a note means after its note, or the note it names, has moved
 * (`docs/decisions/storage-and-credentials/moved-note-links.md`, SUPA-378).
 *
 * The workspace object logs every move in order (`workspaceStore/moveLog.js`) and knows the log number each link was
 * written at. So nothing is guessed: step the note back to where it stood at that number, read the link there, and
 * follow the path it names forward through the log. Pure: no storage, so the control plane's repair
 * (`apps/convex/functions/lib/nodes/movedLinks.ts`) and the object's own sweep read a link the same way.
 *
 * A log row is `{seq, from, to, lost}`: `to: null` for a note erased (or made an old copy), `lost` for a change that
 * could not be written down in order, which makes everything it touched unsure.
 */

import { expressLink, linkTargetOf, parseLinks, relativePath, dirOf, styleOf } from "../links.js";
import { narrowerVisibility } from "../privacy/engine.js";

/** What a replay answers when the log cannot settle it. Never a path. */
export const UNSURE = Symbol("unsure");

export const TRASH = ".context/trash";
export const OLD_COPIES = ".context/old-copies";
export const under = (path, folder) => path === folder || path.startsWith(`${folder}/`);

/** `path` and every folder above it, nearest first. */
function* selfAndAbove(path) {
  for (let at = path; at !== ""; at = at.slice(0, Math.max(0, at.lastIndexOf("/")))) yield at;
}

/** Deep enough that no `../` a real note holds climbs out: only the link's own text is asked about here. */
const DEEP = `${"d/".repeat(64)}n.md`;

/**
 * How one link is remembered: its kind and its text, or `null` for a link this does not follow (a bare name, a web
 * address, an anchor). Two links written the same way in one note are one entry: nothing tells them apart.
 */
export function linkKey(link) {
  return linkTargetOf(link, DEEP)?.kind === "path" ? `${link.kind === "wiki" ? "w" : "i"}${link.target.trim()}` : null;
}

/** The link a `linkKey` stands for, as `resolveLink` takes one. */
export const linkOfKey = (key) => ({ kind: key[0] === "w" ? "wiki" : "inline", target: key.slice(1) });

/** Whether a link reads from its note's own folder, so it changes meaning when the note moves. */
export function isRelativeKey(key) {
  const { kind, target } = linkOfKey(key);
  const file = target.split("#", 1)[0];
  if (kind === "wiki") return styleOf(file) === "relative";
  try {
    return styleOf(decodeURIComponent(file)) === "relative";
  } catch {
    return styleOf(file) === "relative";
  }
}

/** Every path link a text holds, with how many times each is written. */
export function linkCounts(text) {
  const counts = new Map();
  for (const link of parseLinks(text)) {
    const key = linkKey(link);
    if (key !== null) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** The path `key` names, read from `place`, or `null` when it names none (it climbs out of the workspace). */
export const readFrom = (key, place) => linkTargetOf(linkOfKey(key), place)?.path ?? null;

/**
 * The log, read both ways. Rows are found by the folder they name, so a long log costs a link its own moves and never
 * the whole list.
 */
export function moveReplay(rows) {
  const from = new Map();
  const to = new Map();
  const add = (index, path, row) => (index.has(path) ? index.get(path).push(row) : index.set(path, [row]));
  for (const row of [...rows].sort((a, b) => a.seq - b.seq)) {
    add(from, row.from, row);
    // A lost row is met from either end, whichever way the log is read.
    if (row.lost && row.to !== null && row.to !== row.from) add(from, row.to, row);
    if (row.to !== null) add(to, row.to, row);
    if (row.lost && row.to !== row.from) add(to, row.from, row);
  }
  /** The first row past `seq` in `list`, or its index past the end. */
  const after = (list, seq) => {
    let low = 0;
    let high = list.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (list[mid].seq > seq) high = mid;
      else low = mid + 1;
    }
    return low;
  };
  return {
    /** Where the note at `path` now stood just after row `since`. */
    back(path, since) {
      let at = path;
      for (let before = Infinity; ; ) {
        let last = null;
        for (const folder of selfAndAbove(at)) {
          const list = to.get(folder);
          const row = list?.[after(list, before - 1) - 1];
          if (row !== undefined && row.seq > since && (last === null || row.seq > last.seq)) last = row;
        }
        if (last === null) return at;
        if (last.lost) return UNSURE;
        at = last.from + at.slice(last.to.length);
        before = last.seq;
      }
    },
    /**
     * Where the note at `path` just after row `since` is now, and the visibility its destination had at the last move
     * it passed through (`vis`, a privacy visibility string; `null` where none was kept): a target that was private
     * when it moved stays unreachable from a wider note after its owner opens it later (rule 8), while a move made
     * after the owner opened it is judged by that move.
     */
    forwardVisited(path, since, untilSeq = Infinity, accumulate = false) {
      let at = path;
      let lastVis = null;
      let lastRv = null;
      let poisonVis = null;
      let poisonRv = null;
      for (let seen = since; ; ) {
        let next = null;
        for (const folder of selfAndAbove(at)) {
          const list = from.get(folder);
          const row = list?.[after(list, seen)];
          if (row !== undefined && (next === null || row.seq < next.seq)) next = row;
        }
        if (next === null || next.seq > untilSeq) return accumulate
          ? { at, vis: poisonVis ?? lastVis, rv: poisonVis !== null ? poisonRv : lastRv, poison: poisonVis !== null }
          : { at, vis: lastVis, rv: lastRv };
        if (next.lost) return { at: UNSURE, vis: accumulate ? poisonVis ?? lastVis : lastVis, rv: accumulate ? (poisonVis !== null ? poisonRv : lastRv) : lastRv };
        if (next.to === null) return { at: null, vis: accumulate ? poisonVis ?? lastVis : lastVis, rv: accumulate ? (poisonVis !== null ? poisonRv : lastRv) : lastRv };
        // The trash is a place, not a visibility (rule 7): a restore or move out of it carries the pin on. A folder row
        // may keep a narrower per-suffix visibility for a note it carried (`visMap`); a row with none known (`null`,
        // e.g. written before vis was kept) fails closed.
        // A row written by an object older than move-row visibility has neither field: nothing was kept of its
        // destination's visibility, so the link is judged by the rules now as before (deploy window). A row that carries
        // the fields with `vis: null` is a new object's unknown visibility and fails closed below.
        const legacy = next.vis === undefined && next.visMap === undefined;
        if (!under(next.to, TRASH) && !legacy) {
          const map = next.visMap && typeof next.visMap === "object" ? next.visMap : null;
          const suffix = at.slice(next.from.length).replace(/^\/+/, "");
          const rowVis = map !== null && Object.prototype.hasOwnProperty.call(map, suffix) ? map[suffix] : next.vis;
          const hereVis = typeof rowVis === "string" && rowVis !== "" ? rowVis : "@#unknown";
          const hereRv = next.rv ?? null;
          if (accumulate) {
            // Every move while private keeps the link left alone even if the target is later opened and moves again;
            // a restore from the trash counts too (rule 8).
            if (poisonVis === null) { poisonVis = hereVis; poisonRv = hereRv; }
            else poisonVis = poisonVis === "@#unknown" || hereVis === "@#unknown" ? "@#unknown" : narrowerVisibility(poisonVis, hereVis);
            lastVis = hereVis;
            lastRv = hereRv;
          } else {
            lastVis = hereVis;
            lastRv = hereRv;
          }
        }
        at = next.to + at.slice(next.from.length);
        seen = next.seq;
      }
    },
    /**
     * Every row that carried the note at `path` since `since`, oldest first, as `{seq, rv, from, to, after}`: `from`
     * and `to` are the row's own paths (a folder row names a folder), and `after` is the note's own path just after
     * that row, which is what a per-suffix `visMap` is keyed by.
     */
    moves(path, since) {
      const found = [];
      let at = path;
      for (let before = Infinity; ; ) {
        let last = null;
        for (const folder of selfAndAbove(at)) {
          const list = to.get(folder);
          const row = list?.[after(list, before - 1) - 1];
          if (row !== undefined && row.seq > since && (last === null || row.seq > last.seq)) last = row;
        }
        if (last === null) break;
        const legacy = last.vis === undefined && last.visMap === undefined;
        if (last.lost) { found.push({ seq: last.seq, rv: last.rv ?? null, from: last.from, to: last.to, after: at, legacy, lost: true }); break; }
        found.push({ seq: last.seq, rv: last.rv ?? null, from: last.from, to: last.to, after: at, legacy });
        at = last.from + at.slice(last.to.length);
        before = last.seq;
      }
      return found.sort((a, b) => a.seq - b.seq);
    },
    /** The last row that carried the note at `path` since `since`, as `{seq, rv}` (its rules version), or `null`. */
    lastMove(path, since) {
      let at = path;
      for (let before = Infinity; ; ) {
        let last = null;
        for (const folder of selfAndAbove(at)) {
          const list = to.get(folder);
          const row = list?.[after(list, before - 1) - 1];
          if (row !== undefined && row.seq > since && (last === null || row.seq > last.seq)) last = row;
        }
        if (last === null) return null;
        if (last.lost) return null;
        if (last.seq !== undefined) return { seq: last.seq, rv: last.rv ?? null, from: last.from, to: last.to, legacy: last.vis === undefined && last.visMap === undefined };
        at = last.from + at.slice(last.to.length);
        before = last.seq;
      }
    },
    /** Where the note at `path` just after row `since` is now; `null` when it was erased. */
    forward(path, since) {
      return this.forwardVisited(path, since).at;
    },
  };
}


/**
 * Whether a note read at `reader` may reach a target whose visibility is `target`, where `seen` is the visibility
 * its destination had at the last move it passed through (`null` unknown). A sealed or row-token destination is
 * never reached by a broader reader, even if its owner opened the path later (rule 8).
 */
/** @param {string} reader @param {string} target @param {string | null} [seen] */
export function readerReaches(reader, target, seen = null) {
  if (typeof seen === "string" && seen !== "" && seen.startsWith("@#") && seen !== reader) return false;
  const vis = typeof seen === "string" && seen !== "" ? narrowerVisibility(target, seen) : target;
  return narrowerVisibility(reader, vis) === reader;
}

/**
 * What is known of one link: `{mark: true}` (leave it alone), or `{since, pin}`, the log number it was written at and,
 * where its note was last seen somewhere a path cannot say (the trash), that place at that number.
 *
 * `note` is one note's record: `saved`, the number its links were written at; `flag`, 1 when its relative links are
 * left alone and 2 when all are; and `links`, a Map of the ones that differ.
 */
export function linkState(note, key) {
  const own = note.links.get(key);
  if (own !== undefined) return own;
  if (note.flag === 2 || (note.flag === 1 && isRelativeKey(key))) return { mark: true };
  return { since: note.saved };
}

/** The path a link means now: a path, `null` (erased, or it never named one), or `UNSURE`. */
export function meaningOf(replay, place, key, state) {
  return meaningWithVis(replay, place, key, state).means;
}

/** `meaningOf`, with the destination visibility the target had at the last move it passed through (`null` unknown). */
function meaningWithVis(replay, place, key, state, untilSeq = Infinity) {
  if (state.mark) return { means: UNSURE, vis: null, rv: null };
  if (typeof state.pin === "string") {
    if (typeof replay.forwardVisited === "function") {
      const moved = replay.forwardVisited(state.pin, state.since, untilSeq, true);
      return { means: moved.at, vis: moved.vis ?? null, rv: moved.rv ?? null, poison: moved.poison === true };
    }
    return { means: replay.forward(state.pin, state.since), vis: null, rv: null, poison: false };
  }
  const then = replay.back(place, state.since);
  if (then === UNSURE) return { means: UNSURE, vis: null, rv: null };
  const named = readFrom(key, then);
  if (named === null) return { means: null, vis: null, rv: null };
  if (typeof replay.forwardVisited === "function") {
    const moved = replay.forwardVisited(named, state.since, untilSeq, true);
    return { means: moved.at, vis: moved.vis ?? null, rv: moved.rv ?? null, poison: moved.poison === true };
  }
  return { means: replay.forward(named, state.since), vis: null, rv: null, poison: false };
}

/**
 * How a link to `path` is written so that it means it from anywhere: from the root. A note at the top level has no
 * folder to name, and its bare name could be another note's, so a wikilink says `/note` and an inline link says it from
 * the note it is in (a website reads `/note.md` as a page's address). `null` when it would not be read back as `path`.
 */
export function rootedTarget(link, place, path) {
  const hash = link.target.indexOf("#");
  const anchor = hash === -1 ? "" : link.target.slice(hash).trimEnd();
  let target;
  if (path.includes("/")) target = expressLink({ kind: link.kind, target: `root/path${anchor}` }, place, path);
  else if (link.kind === "wiki") target = expressLink({ kind: "wiki", target: `/note${anchor}` }, place, path);
  else {
    const relative = relativePath(dirOf(place), path);
    target = expressLink({ kind: "inline", target: `${relative.startsWith("../") ? "../" : "./"}note${anchor}` }, place, path);
  }
  const again = parseLinks(link.kind === "wiki" ? `[[${target}]]` : `[x](${target})`)[0];
  return again !== undefined && again.target === target && linkTargetOf(again, place)?.path === path ? target : null;
}

/**
 * Rule 8 at every move this note itself made since the link state's `since`: a target that was private then (by its
 * move or by the rules at that version) leaves the link as it was, even if the target opens or moves later. The rules
 * at the target's own move or a later event before this note's move can supersede its move-time visibility.
 * Answers `{mark, vis}`: whether the link must be left alone, and `vis` narrowed by the rules at the last own move.
 */
export function judgeOwnMoves({ replay, place, key, state, carried, vis, ruleAt, rulesVersion, reaches }) {
  let outVis = vis;
  if (typeof replay?.lastMove !== "function" && typeof replay?.moves !== "function") return { mark: false, vis: outVis };
  const allOwn = typeof replay.moves === "function"
    ? replay.moves(place, state.since)
    : [replay.lastMove(place, state.since)].filter((own) => own !== null);
  // A move into or out of the trash is a place change (rule 7), not a move that judges the target's visibility.
  const ownMoves = allOwn.filter((own) => !under(own.from, TRASH) && !(typeof own.to === "string" && under(own.to, TRASH)));
  for (const own of ownMoves) {
    if (own.lost === true) return { mark: true, vis: outVis };
    // A legacy row predates move-row visibility and rule history: judge it as before, with no historical rule check.
    if (own.legacy === true) continue;
    const ownRv = own.rv ?? (typeof ruleAt === "function" ? 0 : null);
    if (ownRv === null) continue;
    const rulesNoNewer = rulesVersion === null || rulesVersion === undefined || ownRv >= rulesVersion;
    const early = meaningWithVis(replay, place, key, state, own.seq);
    let earlyVis = early.vis;
    let earlyRule = null;
    let ruleChecked = false;
    if (typeof early.means === "string" && early.means !== "" && !under(early.means, TRASH) && typeof ruleAt === "function") {
      earlyRule = ruleAt(early.means, ownRv);
      ruleChecked = true;
      if (earlyRule !== null && typeof earlyRule.vis === "string" && (early.rv === null || earlyRule.rv >= early.rv)) {
        earlyVis = earlyVis === null ? earlyRule.vis : narrowerVisibility(earlyVis, earlyRule.vis);
      }
    }
    const noHistory = typeof ruleAt !== "function" || (ruleChecked && earlyRule === null);
    if (noHistory && earlyVis !== null && carried.rv !== null && ownRv > carried.rv && rulesNoNewer) earlyVis = null;
    const checkMeans = typeof early.means === "string" && under(early.means, TRASH)
      ? early.means.replace(/^\.context\/trash\/[^/]+\//, "")
      : early.means;
    if (earlyVis !== null && typeof checkMeans === "string" && !reaches(checkMeans, earlyVis)) return { mark: true, vis: outVis };
    if (own.seq === ownMoves[ownMoves.length - 1].seq) {
      if (earlyRule !== null && typeof earlyRule.vis === "string" && (carried.rv === null || earlyRule.rv >= carried.rv)) {
        outVis = outVis === null ? earlyRule.vis : narrowerVisibility(outVis, earlyRule.vis);
      } else if (noHistory && outVis !== null && carried.rv !== null && ownRv > carried.rv && rulesNoNewer) outVis = null;
    }
  }
  return { mark: false, vis: outVis };
}

/**
 * What becomes of every link in one note, read at log number `tip`.
 *
 * `live(path)`: whether a file stands at `path` then. `reaches(path, vis)`: whether everyone who reads this note may
 * read that one, where `vis` is the visibility its destination had at the last move it passed through (`null`
 * unknown). `rewrite: false` changes no text, and marks what a rewrite would have changed (the object's own sweep).
 *
 * Answers `{text, changed, record, targets}`: the new text or `null`, how many links it changed, the note's record from
 * now on, and the paths it now names. A mark wins over everything else said of the same text.
 */
export function settleNote({ place, note, text, replay, tip, live, reaches = (_path) => true, rewrite = true, rulesVersion = /** @type {number | null} */ (null), ruleAt = /** @type {any} */ (null) }) {
  const outcomes = new Map();
  const say = (key, outcome) => {
    const held = outcomes.get(key);
    // One text, two notes: neither can be told from the other, so neither is touched again.
    const same = held !== undefined && held.mark === outcome.mark && held.pin === outcome.pin;
    outcomes.set(key, held === undefined || same ? outcome : { mark: true });
  };
  const trashed = under(place, TRASH);
  const decided = new Map();
  const decide = (key) => {
    const state = linkState(note, key);
    if (state.mark) return { mark: true };
    const now = readFrom(key, place);
    const carried = meaningWithVis(replay, place, key, state);
    const means = carried.means;
    let vis = carried.vis;
    if (means === null && now === null && typeof state.pin !== "string") return { since: tip };
    if (means === UNSURE || means === null || under(means, OLD_COPIES)) return { mark: true };
    const own = judgeOwnMoves({ replay, place, key, state, carried, vis, ruleAt, rulesVersion, reaches });
    if (own.mark) return { mark: true };
    vis = own.vis;
    // A place only the log can say: the target's in the trash, or what a trashed note meant before it went there.
    // A trash pin carries; a private move-time poison still leaves the link alone (checked at the pre-trash path).
    if (trashed || under(means, TRASH)) {
      const held = under(means, TRASH) ? means.replace(/^\.context\/trash\/[^/]+\//, "") : means;
      if (vis !== null && vis !== undefined && !reaches(held, vis)) return { mark: true };
      return { since: tip, pin: means };
    }
    if (means === now) return reaches(means, vis) ? { since: tip } : { mark: true };
    if (!live(means) || !rewrite || !reaches(means, vis)) return { mark: true };
    return { since: tip, to: means, ...(vis === null ? {} : { vis }) };
  };
  const links = parseLinks(text);
  const targets = new Set();
  let out = "";
  let cursor = 0;
  let changed = 0;
  for (const link of links) {
    const key = linkKey(link);
    if (key === null) continue;
    if (!decided.has(key)) decided.set(key, decide(key));
    const { to, vis: _vis, ...outcome } = decided.get(key);
    const target = to === undefined ? null : rootedTarget(link, place, to);
    if (to !== undefined && target === null) say(key, { mark: true });
    if (target === null) {
      if (to === undefined) say(key, outcome);
      continue;
    }
    say(linkKey({ kind: link.kind, target }), { since: tip });
    targets.add(to);
    out += text.slice(cursor, link.start) + target;
    cursor = link.end;
    changed += 1;
  }
  return { text: changed === 0 ? null : out + text.slice(cursor), changed, record: recordOf(outcomes, note.flag, tip), targets: [...targets] };
}

/** The smallest record that says `outcomes`: a flag stays while a link still leans on it, and only exceptions are kept. */
export function recordOf(outcomes, flag, tip) {
  const kept = { saved: tip, flag: 0, links: new Map() };
  if (flag > 0) for (const [key, outcome] of outcomes) if (outcome.mark && (flag === 2 || isRelativeKey(key))) kept.flag = flag;
  for (const [key, outcome] of outcomes) {
    const usual = linkState({ ...kept, links: new Map() }, key);
    if (outcome.mark ? usual.mark === true : usual.mark !== true && typeof outcome.pin !== "string" && outcome.since === tip) continue;
    kept.links.set(key, outcome.mark ? { mark: true } : outcome);
  }
  return kept;
}

/**
 * What is kept of a sealed note the log has moved since its links were last numbered: its links are inside the
 * ciphertext, so none can be read or followed now, and all are left alone if it is decrypted later (`linkNumbers.js`).
 */
export const sealedRecord = (tip) => ({ saved: tip, flag: 2, links: new Map() });

/**
 * What is kept of a sealed note the log reached only through a link's target (a target moved, trashed or restored), not
 * a move of the note itself: its leave-alone flag and marks stay; a pinned link is carried to where its target now
 * stands (`follow(pin, since)`, through the log) and is left alone when the log cannot tell (erased or a lost row);
 * ordinary link numbers are let go (the ciphertext cannot be read now; they are numbered again at decryption), and the
 * note no longer waits on the row.
 */
export const sealedWaiting = (note, tip, follow = (pin, _since) => pin, reaches = (_path, _vis) => false, judge = {}) => {
  const { place = null, replay = null, ruleAt = null, rulesVersion = null } = judge ?? {};
  const links = new Map();
  for (const [key, state] of note.links) {
    if (state.mark === true) links.set(key, state);
    else if (typeof state.pin === "string") {
      const moved = follow(state.pin, state.since);
      const now = typeof moved === "string" ? moved : moved?.at;
      let vis = typeof moved === "object" && moved !== null ? moved.vis ?? null : null;
      const rv = typeof moved === "object" && moved !== null ? moved.rv ?? null : null;
      // Rule 8 is judged at every move the linking note itself made before it was sealed, before its pin's original
      // `since` is advanced to the tip: once advanced, those moves are behind it forever. If the moves cannot be
      // judged here, fail closed and leave the link alone.
      const canJudge = typeof place === "string" && replay !== null && (typeof replay.moves === "function" || typeof replay.lastMove === "function");
      if (canJudge) {
        const own = judgeOwnMoves({ replay, place, key, state, carried: { vis, rv }, vis, ruleAt, rulesVersion, reaches });
        if (own.mark) { links.set(key, { mark: true }); continue; }
        vis = own.vis;
      } else if (state.since < tip) {
        links.set(key, { mark: true });
        continue;
      }
      // Never point a link where its note's readers may not go (`reachableRenames`/rule 8): a target private at the
      // move stays unreachable even if its owner opens it to the team later; the link is left alone for good. A
      // target in the trash is still carried (rule 7).
      const heldPath = typeof now === "string" && under(now, TRASH) ? now.replace(/^\.context\/trash\/[^/]+\//, "") : now;
      const kept = typeof now === "string" && now !== "" && (under(now, TRASH) ? vis === null || vis === undefined || reaches(heldPath, vis) : reaches(now, vis));
      links.set(key, kept ? { since: tip, pin: now } : { mark: true });
    }
  }
  return { saved: tip, flag: note.flag, links };
};

/** A record as it crosses the wire, and back. */
export const recordToWire = (note) => ({ saved: note.saved, flag: note.flag, links: [...note.links] });
export const recordFromWire = (wire) => ({ saved: wire.saved, flag: wire.flag, links: new Map(wire.links) });
