/**
 * When each link in a note was written, kept as the note is saved (`moveLog.js`,
 * `docs/decisions/storage-and-credentials/moved-note-links.md`).
 *
 * A save says only what the note's text is now. So it is compared with the text it replaces: a link that was there
 * keeps its number, and one that was not is written now. That is a step of its own before the old text goes
 * (`texStore/objects.js` `beforePut`), and only while the log holds something or this note has something kept: a save
 * in a quiet workspace reads two small rows and stops.
 *
 * What is kept for a note is one row for all its links, and one more for each link that differs, so editing a note of
 * a thousand links reads the lines that changed (`recordAfterEdit`) and writes the link that did. A link left alone stays so until its text leaves the note.
 */

import { UNSURE, OLD_COPIES, judgeOwnMoves, linkCounts, linkState, meaningOf, moveReplay, readerReaches, readFrom, recordOf, settleNote, under } from "../moves/linkReplay.js";
import { codeRanges } from "../links.js";
import { isEncryptedNote } from "../encryption/format.js";
import { bumpState, flagNote, rowsPast, ruleVisAt, stateOf } from "./moveLog.js";
import { aboveIn, editBetween, editOfBytes, HEAD_BYTES } from "./noteEdit.js";
import { canSee, effectiveVisibility } from "../privacy/engine.js";
import { parsedRules } from "./parsedRules.js";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const NOTE = /^notes\/([A-Za-z0-9-]{1,128})\.md$/;

/** One note's record (`linkReplay.js` `linkState`), with its version: 0 for a note nothing is kept of. */
export function readRecord(sql, key) {
  const row = all(sql.exec("SELECT saved, flag, rev FROM ws_link_notes WHERE key = ?", key))[0];
  const links = new Map();
  for (const { link, since, mark, pin } of all(sql.exec("SELECT link, since, mark, pin FROM ws_link_state WHERE key = ?", key))) {
    links.set(link, Number(mark) === 1 ? { mark: true } : { since: Number(since), ...(pin === null ? {} : { pin }) });
  }
  return { saved: row === undefined ? stateOf(sql, "base") : Number(row.saved), flag: Number(row?.flag ?? 0), rev: Number(row?.rev ?? 0), links };
}

/** Keep `record` for the note, writing only the links that changed from `held`. */
export function writeRecord(sql, key, record, held = null) {
  if (held === null) sql.exec("DELETE FROM ws_link_state WHERE key = ?", key);
  else for (const link of held.links.keys()) if (!record.links.has(link)) sql.exec("DELETE FROM ws_link_state WHERE key = ? AND link = ?", key, link);
  for (const [link, state] of record.links) {
    if (held?.links.get(link) === state) continue;
    sql.exec(
      `INSERT INTO ws_link_state (key, link, since, mark, pin) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(key, link) DO UPDATE SET since = excluded.since, mark = excluded.mark, pin = excluded.pin`,
      key, link, state.mark ? null : state.since, state.mark ? 1 : 0, state.pin ?? null,
    );
  }
  sql.exec(
    "INSERT INTO ws_link_notes (key, saved, flag, rev) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET saved = excluded.saved, flag = excluded.flag, rev = excluded.rev",
    key, record.saved, record.flag, bumpState(sql, "revs"),
  );
}

export function forgetRecord(sql, key) {
  sql.exec("DELETE FROM ws_link_notes WHERE key = ?", key);
  sql.exec("DELETE FROM ws_link_state WHERE key = ?", key);
}

/** The path of the live note whose text is at `key`, or `null`. */
export function placeOf(sql, key) {
  const noteId = NOTE.exec(key)?.[1];
  if (noteId === undefined) return null;
  return all(sql.exec("SELECT path FROM ws_rows WHERE note_id = ? AND gone = 0 AND kind = 'file' AND COALESCE(storage_key, ?) = ? ORDER BY at DESC LIMIT 1", noteId, key, key))[0]?.path ?? null;
}

/** Put into `record` what is known of one link the new text holds `count` times and the old one held `times`. */
function carry(record, { held, key, times, count, tip, coming, elsewhere }) {
  const state = times > 0 ? linkState(held, key) : { since: tip };
  const added = count > times;
  // The same text, written once more: if it would name another note now, neither can be told from the other.
  const mark = state.mark || (added && (coming || (times > 0 && elsewhere(key, state))));
  const own = held.links.get(key);
  if (mark) state.mark && own === undefined ? null : record.links.set(key, own?.mark ? own : { mark: true });
  else if (times > 0) own !== undefined && record.links.set(key, own);
  else if (record.flag > 0 || tip !== held.saved) record.links.set(key, state);
}

/** An inline link left open at the end of `text`'s last line, which may close on a later one. */
const leftOpen = (text) => /\]\([^)\n]*$/.test(text.slice(text.lastIndexOf("\n") + 1));
/** Lines looked at for a link that is written elsewhere in the note too, before the whole text is read instead. */
const LINES_TRIED = 64;

/**
 * Whether the link `key` is written in `text` outside the lines from `start` to `end` as well: `false` when its target
 * is nowhere else, `true` once one plain line there holds it, and `null` when only the whole text can say.
 */
function writtenBeside(text, key, { start, end, inCode }) {
  const target = key.slice(1);
  let tried = 0;
  let at = text.indexOf(target);
  while (at !== -1) {
    if (at >= start && at < end) {
      at = text.indexOf(target, end);
      continue;
    }
    if (tried === LINES_TRIED) return null;
    tried += 1;
    const from = text.lastIndexOf("\n", at) + 1;
    const newline = text.indexOf("\n", at);
    const line = text.slice(from, newline === -1 ? text.length : newline);
    // A line with no backtick or tilde is code as a whole or not at all, and reads alone as it does in the note.
    if (!/[`~]/.test(line) && linkCounts(line).has(key) && !leftOpen(aboveIn(text, from)) && !inCode(from)) return true;
    at = newline === -1 ? -1 : text.indexOf(target, newline);
  }
  return tried === 0 ? false : null;
}

/**
 * `recordAfterSave` from the changed lines alone, or `null` where they do not settle it and the whole of both texts has
 * to be read. A link never runs past its line but for the space before its closing bracket, and what is code is decided
 * by backticks and tildes, so with none of either in those lines every other link in the note is as it was.
 */
export function recordAfterEdit({ held, before, after, edit = editBetween(before, after), ...rest }) {
  if (/[`~]/.test(edit.before) || /[`~]/.test(edit.after)) return null;
  if ([edit.above, edit.before.trimEnd(), edit.after.trimEnd()].some(leftOpen)) return null;
  if (edit.above === "" && edit.far) return null;
  if (!edit.before.includes("[") && !edit.after.includes("[")) return held;
  const was = linkCounts(edit.before);
  const now = linkCounts(edit.after);
  const differ = [...new Set([...was.keys(), ...now.keys()])].filter((key) => (was.get(key) ?? 0) !== (now.get(key) ?? 0));
  if (differ.length === 0) return held;
  // Only now is the whole of the new text read: what is code, and where else a link stands, is said by all of it.
  const { text, start } = edit.whole();
  let code = null;
  const inCode = (at) => (code ??= codeRanges(text)).some(([from, to]) => from <= at && at < to);
  if (inCode(start)) return held;
  const record = { saved: held.saved, flag: held.flag, links: new Map(held.links) };
  for (const key of differ) {
    const beside = writtenBeside(text, key, { start, end: start + edit.after.length, inCode });
    if (beside === null) return null;
    // Once is enough to know it was there and still is: `carry` asks only that, and whether there are more now.
    const others = beside ? 1 : 0;
    record.links.delete(key);
    if (others > 0 || now.has(key)) carry(record, { held, key, times: others + (was.get(key) ?? 0), count: others + (now.get(key) ?? 0), ...rest });
  }
  return record;
}

/**
 * The record a note has once its text is `after`, from the one it had when its text was `before` (`null`: a new note).
 * `coming`: a move is on its way that this object has not heard, so a new link may name what stands there or what is
 * about to, and is left alone. `elsewhere(key, state)`: whether a link already here means another note than the same
 * text would mean if written now.
 */
export function recordAfterSave({ held, before, after, tip, coming, elsewhere }) {
  const now = linkCounts(after);
  if (before === null) {
    const outcomes = new Map([...now.keys()].map((key) => [key, coming ? { mark: true } : { since: tip }]));
    return recordOf(outcomes, 0, tip);
  }
  const was = linkCounts(before);
  const record = { saved: held.saved, flag: held.flag, links: new Map() };
  let kept = false;
  for (const [key, count] of now) {
    const times = was.get(key) ?? 0;
    if (times > 0) kept = true;
    carry(record, { held, key, times, count, tip, coming, elsewhere });
  }
  // Nothing of the old text is left to lean on its number.
  return kept ? record : recordOf(new Map([...now.keys()].map((key) => [key, linkState(record, key)])), 0, tip);
}

/**
 * What a note's record becomes when its text is decrypted after it moved while sealed: every link it holds is left alone
 * (`linkState`), or only its relative ones where the record still carried that flag. Leave-alone marks and pins kept
 * before it was sealed stay on the links they named.
 */
function recordAfterUnseal(text, tip, held, moved) {
  const flag = !moved && held.flag === 1 ? 1 : 0;
  const note = { saved: tip, flag, links: new Map() };
  const outcomes = new Map();
  for (const key of linkCounts(text).keys()) {
    const own = held.links.get(key);
    if (moved || held.flag === 2 || own?.mark === true) outcomes.set(key, { mark: true });
    else if (typeof own?.pin === "string") outcomes.set(key, own);
    else outcomes.set(key, linkState(note, key));
  }
  return recordOf(outcomes, flag, tip);
}

const decode = (bytes) => new TextDecoder().decode(bytes);
/**
 * Whether the note beginning with `head` is sealed. `isEncryptedNote` needs the front matter's closing fence, so when
 * `head` starts one that does not close within it, `whole` is read instead.
 */
function sealedHead(head, whole) {
  const text = decode(head);
  const start = text.startsWith("\ufeff") ? 1 : 0;
  if (text.slice(start).startsWith("---") && text.indexOf("\n---", start + 3) < 0) return isEncryptedNote(decode(whole()));
  return isEncryptedNote(text);
}
/** The first `HEAD_BYTES` of a stored object, read a piece at a time: enough for front matter, never the whole note. */
function oldHead(old) {
  if (old.pieces === 0) return new Uint8Array(0);
  const parts = [];
  let size = 0;
  for (let n = 0; n < old.pieces && size < HEAD_BYTES; n += 1) {
    const piece = old.piece(n);
    const take = piece.subarray(0, HEAD_BYTES - size);
    parts.push(take);
    size += take.byteLength;
  }
  if (parts.length === 1) return parts[0];
  const head = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    head.set(part, at);
    at += part.byteLength;
  }
  return head;
}

/**
 * Whether the note at `key` moved after its links were numbered, according to the log: a row since then carried the
 * place it stands at now, at that place or a folder above it (its own move, or one away and back or through the
 * trash). Asked for the place's folders alone, through the indexes, so a long log costs a lookup and not a read of
 * every row since.
 */
export function movedSince(sql, key, since) {
  const place = placeOf(sql, key);
  if (place === null) return true;
  const folders = [];
  for (let at = place; at !== ""; at = at.slice(0, Math.max(0, at.lastIndexOf("/")))) folders.push(at);
  // One JSON parameter, not one per folder: a deep path can have more folders than a statement's bound-parameter cap.
  const marks = JSON.stringify(folders);
  const rows = all(
    sql.exec(
      `SELECT 1 AS hit FROM ws_move_log WHERE seq > ? AND (src IN (SELECT value FROM json_each(?)) OR (dst IS NOT NULL AND dst IN (SELECT value FROM json_each(?))))
       UNION ALL
       SELECT 1 AS hit FROM ws_move_lost WHERE seq > ? AND (src IN (SELECT value FROM json_each(?)) OR (dst IS NOT NULL AND dst IN (SELECT value FROM json_each(?))))
       LIMIT 1`,
      since, marks, marks, since, marks, marks,
    ),
  );
  return rows.length > 0;
}

/** The save step over one object's `sql`. `coming()` says whether a change of the control plane's is on its way. */
export function linkNumbers(sql, { coming = () => false, store = null } = {}) {
  let replayed = null;
  /** The whole log read once, until it changes. */
  const replayNow = () => {
    const at = `${stateOf(sql, "seq")}:${stateOf(sql, "base")}`;
    if (replayed?.at !== at) replayed = { at, replay: moveReplay(rowsPast(sql, stateOf(sql, "base"))) };
    return replayed.replay;
  };
  /**
   * A note just decrypted, its links settled against its record: a pinned target carried through the log is followed
   * now when the note stands elsewhere and the object's rules let every reader of the note follow it; a link that
   * cannot be judged (rules unreadable) or followed is left alone. Returns the record and the rewritten bytes, if any.
   */
  const settleDecrypted = (key, text, record, tip) => {
    const place = placeOf(sql, key);
    if (place === null) return { record, bytes: null };
    const workspace = typeof store === "function" ? store() : store;
    const held = workspace?.rows?.rules?.("member") ?? null;
    let reach = () => false;
    if (held !== null) {
      const { rules, overrides } = parsedRules(held);
      const reader = effectiveVisibility(place, rules, overrides);
      reach = (path, seen) => {
        if (!canSee(path, "private", rules, overrides, null)) return false;
        return readerReaches(reader, effectiveVisibility(path, rules, overrides), seen);
      };
    }
    const live = (path) => all(sql.exec("SELECT 1 FROM ws_rows WHERE path = ? AND gone = 0 AND kind = 'file' LIMIT 1", path)).length > 0;
    const settled = settleNote({ place, note: record, text, replay: replayNow(), tip, live, reaches: reach, rulesVersion: held?.accessVersion ?? null, ruleAt: (target, rv) => ruleVisAt(sql, target, rv) });
    return { record: settled.record, bytes: settled.text === null ? null : new TextEncoder().encode(settled.text) };
  };
  /** Rules, reachability and rule history for one note's current place, or `null` when no rules are held. */
  const rulesNow = (place) => {
    const workspace = typeof store === "function" ? store() : store;
    const held = workspace?.rows?.rules?.("member") ?? null;
    if (held === null) return null;
    const { rules, overrides } = parsedRules(held);
    const reader = effectiveVisibility(place, rules, overrides);
    return {
      rulesVersion: held.accessVersion ?? null,
      ruleAt: (target, rv) => ruleVisAt(sql, target, rv),
      reaches: (path, seen) => {
        if (!canSee(path, "private", rules, overrides, null)) return false;
        return readerReaches(reader, effectiveVisibility(path, rules, overrides), seen);
      },
    };
  };
  const step = (key, bytes, old) => {
    const tip = stateOf(sql, "seq");
    const held = readRecord(sql, key);
    const gap = coming();
    if (tip === stateOf(sql, "base") && held.rev === 0 && !gap) return null;
    const save = {
      held, tip, coming: gap,
      elsewhere: (link, state) => {
        const place = placeOf(sql, key);
        return place === null || meaningOf(replayNow(), place, link, state) !== readFrom(link, place);
      },
    };
    // A read that fails here is caught by `beforePut`: the note's links are left alone and the save still lands.
    const sealedNew = sealedHead(bytes.subarray(0, HEAD_BYTES), () => bytes);
    const sealedOld = old !== null && sealedHead(oldHead(old), () => old.whole());
    let decodedNew = null;
    const after = () => (sealedNew ? "" : (decodedNew ??= decode(bytes)));
    // A note that was encrypted when it moved, and is decrypted later: its links were written somewhere the
    // ciphertext never recorded, so none is counted as written at the decryption. Leave them all alone. A note
    // encrypted and decrypted in place did not move while sealed, so its links are numbered as any other save.
    // A move after the seal is either still in the log or was marked on the record by the sweep (`sealedRecord`),
    // so a repair or an emptied log in between does not lose it. Only a note already sealed before this save counts
    // moves as moves while sealed: encrypting a plaintext note never leaves its links alone for a move it made while
    // its text could still be read.
    const moved = old !== null && sealedOld && movedSince(sql, key, held.saved);
    const marked = [...held.links.values()].some((state) => state.mark === true || typeof state.pin === "string");
    const unsealed = sealedOld && !sealedNew && (moved || held.flag > 0 || marked);
    // Encrypting a plaintext note while moves it still waits on are in the log (its own, or its links' targets): remember
    // where each path link pointed from the place and number it was written at, as a pin at that target, so decryption
    // still follows the move after the sealed save advances `saved` past it. Rule 8 at the note's own moves is judged
    // now, before those moves pass behind the seal; a link it hides or that cannot be judged is left alone for good.
    const plainSeal = old !== null && !sealedOld && sealedNew;
    const earliest = Math.min(
      held.saved,
      ...[...held.links.values()].filter((state) => state.mark !== true && typeof state.pin !== "string" && typeof state.since === "number").map((state) => state.since),
    );
    const pendingSeal = plainSeal && stateOf(sql, "seq") > earliest;
    let record;
    let replacement = null;
    if (sealedNew) {
      // Links stay inside the ciphertext while it is sealed: a move made since they were numbered cannot be followed
      // there, so keep the note's links left alone for a later decryption even as this save advances `saved` past it.
      // Leave-alone marks and pins already kept stay too.
      const keep = new Map([...held.links].filter(([, state]) => state.mark === true || typeof state.pin === "string"));
      let links = moved ? new Map() : keep;
      let flag = moved ? 2 : held.flag;
      if (pendingSeal) {
        const place = placeOf(sql, key);
        if (place === null) {
          // Where the note stood when its links were numbered cannot be told: fail closed like a sealed move.
          links = new Map();
          flag = 2;
        } else {
          const replay = replayNow();
          const ctx = rulesNow(place);
          links = new Map(keep);
          const ownBySince = new Map();
          for (const linkKey of linkCounts(decode(old.whole())).keys()) {
            if (links.has(linkKey)) continue;
            const state = linkState(held, linkKey);
            if (state.mark === true) { links.set(linkKey, { mark: true }); continue; }
            if (typeof state.pin === "string") { links.set(linkKey, state); continue; }
            const since = state.since;
            const then = replay.back(place, since);
            if (then === UNSURE || then === null) { links.set(linkKey, { mark: true }); continue; }
            const target = readFrom(linkKey, then);
            if (typeof target !== "string") continue;
            const walked = replay.forwardVisited(target, since, Infinity, true);
            let ownMoves = ownBySince.get(since);
            if (ownMoves === undefined) {
              ownMoves = typeof replay.moves === "function" ? replay.moves(place, since) : [];
              ownBySince.set(since, ownMoves);
            }
            const affected = ownMoves.length > 0 || walked.at !== target || walked.poison === true || walked.rv !== null || walked.vis !== null;
            if (!affected) continue;
            if (walked.at === UNSURE || walked.at === null || (typeof walked.at === "string" && under(walked.at, OLD_COPIES))) {
              links.set(linkKey, { mark: true });
              continue;
            }
            if (ctx === null) { links.set(linkKey, { mark: true }); continue; }
            const own = judgeOwnMoves({
              replay, place, key: linkKey, state, carried: { vis: walked.vis ?? null, rv: walked.rv ?? null }, vis: walked.vis ?? null,
              ruleAt: ctx.ruleAt, rulesVersion: ctx.rulesVersion, reaches: ctx.reaches,
            });
            if (own.mark) { links.set(linkKey, { mark: true }); continue; }
            links.set(linkKey, { since, pin: target });
          }
        }
      }
      record = { saved: tip, flag, links };
    } else if (unsealed) {
      const text = after();
      const base = recordAfterUnseal(text, tip, held, moved);
      const settled = settleDecrypted(key, text, base, tip);
      record = settled.record;
      replacement = settled.bytes;
    } else {
      const edit = old === null ? null : editOfBytes(old, bytes);
      record = edit === null ? null : recordAfterEdit({ ...save, edit });
      if (record === null) {
        const before = old === null ? null : sealedOld || sealedNew ? "" : decode(old.whole());
        record = recordAfterSave({ ...save, before, after: after() });
      }
    }
    const same = record.saved === held.saved && record.flag === held.flag && record.links.size === held.links.size && [...record.links].every(([link, state]) => held.links.get(link) === state);
    if (same) return replacement;
    writeRecord(sql, key, record, held);
    return replacement;
  };
  return {
    replayNow,
    /**
     * A note's text is about to be replaced. `old` reads the bytes there now (`null`: a new note). A failure here never fails the
     * save: that note's links are left alone instead, since when each was written is no longer known.
     */
    beforePut(key, bytes, old) {
      if (!NOTE.test(key)) return undefined;
      try {
        return step(key, bytes, old) ?? undefined;
      } catch (error) {
        console.log(JSON.stringify({ event: "link_numbers_failed", reason: String(error?.name ?? "Error") }));
        try {
          flagNote(sql, key, 2);
        } catch {
          console.log(JSON.stringify({ event: "link_numbers_unmarked", reason: "sql" }));
        }
        return undefined;
      }
    },
  };
}
