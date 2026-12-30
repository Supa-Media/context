/**
 * Bare names (`[[plan]]`) and `area:` lines after a move, where the workspace's object logs moves
 * (`movedLinks.ts`, `docs/decisions/storage-and-credentials/moved-note-links.md`).
 *
 * A bare name is no path, so the log says nothing of what it means and the rewrite works from the queue's pairs, old
 * name to new, as it always has. But a pair is as old as its entry: its note may have moved again since. And a name that
 * another note has too is written as a path, which counts as written now, so a stale one would never be put right. So
 * each pair is carried to where its note is by the log, dropped where that cannot be told, and the note is saved with
 * its new links numbered as the repair read the log.
 */

import { CLOCK_SKEW_TOLERANCE_MS } from "../cloudflare";
import { isEncryptedNote } from "../noteEncryption";
import { isPlumbing } from "../privacy";
import type { LinksInObject, MoveRow } from "./movedLinks";
import { linkCounts, linkState, moveReplay, readFrom, recordFromWire, recordToWire, settleNote, under } from "../../../../mcp/src/moves/linkReplay.js";

export type Pair = { from: string; to: string };
type Rewrite = (text: string) => { text: string; changed: number } | null;
/** What became of one note: links changed (0 for none), or `null` where it has to be tried again. */
export type SaveNames = (path: string, rewrite: Rewrite) => Promise<number | null>;

const TRIES = 3;

/** Where each pair's note is now, kept up with the log as a repair reads it. */
export function pairsNow(pairs: readonly Pair[], movedOn: readonly string[], queuedAt?: number) {
  // Moved on by a later entry: the log that said where may be gone, so nothing is said of it here.
  const gone = new Set(movedOn);
  const at = new Map<string, string>();
  for (const { from, to } of pairs) if (from !== to && !gone.has(to)) at.set(from, to);
  let tip: number | null = null;
  // Pairs whose move the log never held, by the name they left: made before it began, so no link is followed for them.
  const unlogged = new Set<string>();

  /** The place a pair's note went to, by a log that may hold the pair's own move. */
  const first = (rows: readonly MoveRow[], base: number, started?: number) => {
    const replay = moveReplay(rows as never);
    // Queued before the log started (or the log never emptied yet): its move is not in the log at all, rather
    // than one the log emptied away. An empty log still says so by itself. Otherwise compare the queue time (the
    // control plane's clock) with the log's start (the object's clock), allowing how far the object's clock may
    // be behind ours; a start time that is absent (zero or less, or not a number) is no time to compare against, so
    // the move is taken as queued before the log began.
    const began = typeof started === "number" && Number.isFinite(started) && started > 0;
    let early = base === 0;
    if (!early && queuedAt !== undefined) early = !began || queuedAt <= (started ?? 0) + CLOCK_SKEW_TOLERANCE_MS;
    for (const [from, to] of at) {
      const away = rows.filter((row) => under(from, row.from));
      const own = away.filter((row) => !row.lost && row.to !== null && row.to + from.slice(row.from.length) === to);
      // Moved off that name and never to this one, or more than once: two notes, or moves the object heard of as one.
      const here = away.length === 0 ? replay.forward(to, base) : own.length === 1 && away.length === 1 ? replay.forward(to, own[0]!.seq) : null;
      set(from, here);
      if (early && away.length === 0) unlogged.add(from);
    }
  };
  const set = (from: string, here: unknown) => {
    if (typeof here === "string" && !isPlumbing(here)) at.set(from, here);
    else at.delete(from);
  };

  return {
    /** The number to ask for the moves since, or `undefined` before the first answer. */
    since: () => tip ?? undefined,
    /** Take in what one answer said has moved. Answers whether any pair changed. */
    follow({ moved, base, tip: next, started }: { moved: readonly MoveRow[]; base: number; tip: number; started?: number }): boolean {
      const before = JSON.stringify([...at]);
      if (tip === null) first(moved, base, started);
      // Emptied by somebody else since it was last read: what moved in between is not known.
      else if (base > tip) at.clear();
      else if (moved.length > 0) {
        const replay = moveReplay(moved as never);
        for (const [from, to] of [...at]) set(from, replay.forward(to, tip));
      }
      tip = next;
      return JSON.stringify([...at]) !== before;
    },
    renames: () => new Map([...at].filter(([from, to]) => from !== to && !unlogged.has(from))),
    /**
     * The moves made before the log began, whose links that are paths have to be followed by name too. Not where a note
     * stands at the old name now: a link there may be that note's.
     */
    async beforeLog(links: LinksInObject): Promise<Map<string, string>> {
      const early = [...at].filter(([from, to]) => from !== to && unlogged.has(from));
      if (early.length === 0 || tip === null) return new Map();
      const { live } = await links.live({ at: tip, paths: early.map(([from]) => from) });
      return new Map(early.filter((_, index) => live[index] === false));
    },
  };
}

/** Saves a note's rewritten names through the object, or not at all when anything it was judged by has changed. */
export function saveNames(links: LinksInObject, pairs: ReturnType<typeof pairsNow>, onRewritten?: (path: string) => void): SaveNames {
  return async (path, rewrite) => {
    for (let attempt = 0; attempt < TRIES; attempt += 1) {
      const page = await links.waiting({ of: [path], since: pairs.since() });
      if (page.served !== true || page.behind === true) return null;
      // One of the notes went somewhere else: every name is worked out again, on the next pass.
      if (pairs.follow(page)) return null;
      const note = page.notes[0];
      if (note === undefined || isEncryptedNote(note.text)) return 0;
      const next = rewrite(note.text);
      if (next === null) return 0;

      let waits = false;
      const settled = settleNote({ place: note.path, note: recordFromWire(note.record as never), text: note.text, replay: moveReplay(page.rows as never), tip: page.tip, live: () => ((waits = true), false) });
      // A path in it waits too, for a move made just now: that is followed first.
      if (waits) return null;
      const before = linkCounts(note.text);
      const written = [...linkCounts(next.text)].filter(([key, count]) => count > (before.get(key) ?? 0)).map(([key]) => key as string);
      // The same text is already there and means another note, or nobody knows which: a second one would be lost in it.
      if (written.some((key) => { const state = linkState(settled.record, key); return state.mark === true || typeof state.pin === "string"; })) return 0;
      const targets = [...new Set(written.map((key) => readFrom(key, note.path)).filter((target): target is string => target !== null))];
      if (targets.length > 0 && !(await links.live({ at: page.tip, paths: targets })).live.every(Boolean)) return null;

      const answer = await links
        .save({ key: note.key, etag: note.etag, rev: note.rev, record: recordToWire(settled.record), base: page.base, losses: page.losses, tip: page.tip, text: next.text, targets })
        .catch(() => null);
      if (answer?.saved === true) {
        onRewritten?.(answer.path ?? path);
        return next.changed;
      }
      if (answer?.reason === "readers" || answer?.reason === "sealed") return 0;
      if (answer?.reason === "behind") return null;
    }
    return null;
  };
}
