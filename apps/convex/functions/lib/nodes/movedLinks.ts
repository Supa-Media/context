/**
 * Following links through the workspace object's log of moves
 * (`docs/decisions/storage-and-credentials/moved-note-links.md`, SUPA-378).
 *
 * The object says which notes hold a link a move may have changed, and hands over in one answer the log and everything
 * it keeps of each note (`apps/mcp/src/workspaceStore/linkSweep.js`). What each link means is worked out here
 * (`apps/mcp/src/moves/linkReplay.js`), so the object is not held while a log is read, and a note is saved only if
 * nothing read of it has changed. Whatever landed meanwhile is ahead of the number it is saved at, and comes back on
 * the next page.
 *
 * Nothing here is stored or logged but counts: link texts and paths stay in the object.
 */

import { canSee, effectiveVisibility, narrowerVisibility } from "../privacy";
import type { Clearance } from "../clearance";
import { isEncryptedNote } from "../noteEncryption";
import type { PrivacyState } from "../fileOps/privacyState";
import { ObjectLacksCall } from "../rowWatch/objectDoor";
import type { pairsNow } from "./movedNames";
import { moveReplay, readerReaches, recordFromWire, recordToWire, sealedRecord, sealedWaiting, settleNote, under } from "../../../../mcp/src/moves/linkReplay.js";

export type MoveRow = { seq: number; from: string; to: string | null; lost: boolean; vis?: string | null; rv?: number | null; visMap?: Record<string, string> | null };
type Wire = { saved: number; flag: number; links: [string, unknown][] };
type WaitingNote = { key: string; path: string; etag: string; rev: number; record: Wire; text: string };
type Waiting =
  | { served: false }
  | { served: true; behind: true }
  | { served: true; behind?: undefined; tip: number; base: number; losses: number; rulesVersion?: number | null; ruleVis?: { kind: string; path: string; rv: number; vis: string; active?: number }[]; started?: number; rows: unknown[]; moved: MoveRow[]; notes: WaitingNote[]; more: boolean };
type Saved = { served: boolean; saved: boolean; reason?: string; path?: string; blocked?: string[] };

/** The object's link calls, as the store carries them (`apps/mcp/src/store/workspaceRouting.js`). */
export type LinksInObject = {
  waiting: (fields: { skip?: string[]; since?: number; of?: string[] }) => Promise<Waiting>;
  live: (fields: { at: number; paths: string[]; to?: string[] }) => Promise<{ served: boolean; live: boolean[]; logged?: (boolean | null)[] }>;
  settle: (fields: { base: number; losses: number; notes: unknown[] }) => Promise<{ served: boolean; stale: string[] }>;
  save: (fields: Record<string, unknown>) => Promise<Saved>;
  expire: () => Promise<{ served: boolean }>;
};

export const linksInObject = (store: unknown): LinksInObject | null => (store as { linksInObject?: LinksInObject }).linksInObject ?? null;

export interface MovedLinks {
  notes: number;
  links: number;
  /** Notes that changed under this pass each time it tried. */
  failed: number;
  /** A change is still on its way to or from the object, or this pass ran out of time: ask again, nothing has failed. */
  behind: boolean;
}

/** Notes saved at once. */
const SAVES_AT_ONCE = 4;
/** Times one pass tries a note that keeps changing. */
const TRIES = 3;
/** The mirror takes a move moments after it queues the repair: how long a pass waits for that before it hands back. */
const BEHIND_WAITS = 8;
const BEHIND_WAIT_MS = 250;
/** Well inside the queue's lease (`REPAIR_LEASE_MS`), so two passes never work on one workspace. */
const PASS_MS = 4 * 60 * 1000;

/** An object older than the log keeps none, and says so by not knowing the call. Any other failure is tried again. */
const noCall = (error: unknown): Waiting => {
  if (error instanceof ObjectLacksCall) return { served: false };
  throw error;
};

/** Follow every waiting link, a page of notes at a time. `null` where the object keeps no log, and nothing was done. */
export async function repairMovedLinks(
  links: LinksInObject,
  {
    clearance,
    rules,
    onRewritten,
    pairs,
  }: { clearance: Clearance; rules: () => Promise<PrivacyState>; onRewritten?: (path: string) => void; pairs: ReturnType<typeof pairsNow> },
): Promise<MovedLinks | null> {
  const done: MovedLinks = { notes: 0, links: 0, failed: 0, behind: false };
  const tries = new Map<string, number>();
  const started = Date.now();
  let waits = 0;
  for (;;) {
    const skip = [...tries].filter(([, count]) => count >= TRIES).map(([key]) => key);
    const page = await links.waiting({ skip, since: pairs.since() }).catch(noCall);
    if (page.served !== true) return null;
    if (page.behind === true) {
      waits += 1;
      if (waits > BEHIND_WAITS) return { ...done, behind: true };
      await new Promise((resolve) => setTimeout(resolve, BEHIND_WAIT_MS));
      continue;
    }
    pairs.follow(page);
    // Nothing left, or nothing left but the notes this pass has given up on.
    if (page.notes.length === 0 && (!page.more || skip.length > 0)) return { ...done, failed: skip.length };
    if (Date.now() - started > PASS_MS) return { ...done, behind: true };
    if (page.notes.length === 0) continue;

    const state = await rules();
    if (state.invalid) return { ...done, behind: true };
    const { tip, base, losses } = page;
    const replay = moveReplay(page.rows as never);
    const sees = (path: string) => canSee(path, clearance.scope, state.rules, state.overrides, clearance.names);
    const visibility = (path: string) => effectiveVisibility(path, state.rules, state.overrides);
    // Whether the log carried this note's own place since its links were numbered: only then was it moved while sealed.
    const movedOwn = (place: string, saved: number) =>
      replay.back(place, saved) !== place ||
      (page.rows as MoveRow[]).some((row) => row.seq > saved && (under(place, row.from) || (row.to !== null && under(place, row.to))));
    const canReach = (place: string, path: string, seen: unknown) =>
      sees(path) && readerReaches(visibility(place), visibility(path), typeof seen === "string" ? seen : null);
    const hasRuleVis = Array.isArray(page.ruleVis);
    const ruleVis = hasRuleVis ? page.ruleVis! : [];
    const ruleAt = (path: string, rv: number): { vis: string; rv: number } | null => {
      if (!hasRuleVis) return null;
      const folded = path.normalize("NFC").toLowerCase();
      let tombstone = 0;
      const latest = new Map<string, { vis: string; rv: number; active: boolean }>();
      for (const row of ruleVis) {
        if (row.rv > rv || row.kind !== "note" || row.path.normalize("NFC").toLowerCase() !== folded) continue;
        const held = latest.get(row.path);
        if (held === undefined || row.rv > held.rv) latest.set(row.path, { vis: row.vis, rv: row.rv, active: row.active !== 0 });
      }
      let exact: { vis: string; rv: number } | null = null;
      let narrow: any = null;
      let activeRv = 0;
      for (const [notePath, row] of latest) {
        if (!row.active) { tombstone = Math.max(tombstone, row.rv); continue; }
        if (notePath === path) exact = { vis: row.vis, rv: row.rv };
        if (row.vis === "team") continue;
        narrow = narrow === null ? row.vis : narrowerVisibility(narrow as never, row.vis as never);
        activeRv = Math.max(activeRv, row.rv);
      }
      if (exact !== null || narrow !== null) {
        let effective: string;
        if (exact?.vis === "private") effective = "private";
        else if (narrow === null) effective = exact!.vis;
        else if (exact === null || exact.vis === "team") effective = narrow;
        else effective = narrowerVisibility(narrow as never, exact.vis as never) as string;
        return { vis: effective, rv: Math.max(activeRv, exact === null ? 0 : exact.rv, tombstone) };
      }
      const folders = new Map<string, { vis: string; rv: number; active: boolean }>();
      for (const row of ruleVis) {
        if (row.rv > rv || row.kind !== "folder") continue;
        if (path !== row.path && !path.startsWith(`${row.path}/`)) continue;
        const held = folders.get(row.path);
        if (held === undefined || row.rv > held.rv) folders.set(row.path, { vis: row.vis, rv: row.rv, active: row.active !== 0 });
      }
      const ranked = [...folders.entries()].sort((a, b) => b[0].length - a[0].length);
      for (const [, row] of ranked) {
        if (row.active) return { vis: row.vis, rv: Math.max(tombstone, row.rv) };
        tombstone = Math.max(tombstone, row.rv);
      }
      return { vis: "private", rv: tombstone };
    };
    const plan = (note: WaitingNote, live: (path: string) => boolean, blocked: ReadonlySet<string>) => {
      const wire = recordFromWire(note.record as never);
      // The links of an encrypted note are inside its ciphertext: it has none to follow. A move of the note itself
      // while sealed leaves every link it holds alone if it is decrypted later; a row that reached it only through a
      // link's target leaves its flag and marks and lets its links be numbered at decryption, carrying a pin to a
      // target the note's readers may still open and leaving it alone otherwise.
      if (isEncryptedNote(note.text)) {
        return {
          text: null,
          changed: 0,
          record: movedOwn(note.path, wire.saved)
            ? sealedRecord(tip)
            : sealedWaiting(wire, tip, (pin, since) => replay.forwardVisited(pin, since, Infinity, true), (path, seen) => canReach(note.path, path, seen)),
          targets: [],
        };
      }
      return settleNote({
        place: note.path,
        note: wire,
        text: note.text,
        replay,
        tip,
        live,
        rewrite: sees(note.path),
        rulesVersion: page.rulesVersion ?? null,
        ruleAt: hasRuleVis ? ruleAt : null,
        // Never to a name some of the note's own readers could not open (`reachableRenames`).
        reaches: (path: string, seen?: unknown) => !blocked.has(path) && canReach(note.path, path, seen),
      });
    };

    // Which of the notes these links mean stood there at that number: asked once for the page.
    const asked = new Set<string>();
    for (const note of page.notes) plan(note, (path) => (asked.add(path), false), new Set());
    const paths = [...asked];
    const { live } = paths.length === 0 ? { live: [] } : await links.live({ at: tip, paths });
    const standing = new Set(paths.filter((_, index) => live[index] === true));
    const isLive = (path: string) => standing.has(path);

    const missed = (key: string) => tries.set(key, (tries.get(key) ?? 0) + 1);
    const kept = (note: WaitingNote, record: unknown) => ({ key: note.key, etag: note.etag, rev: note.rev, record: recordToWire(record as never) });
    const settled: unknown[] = [];
    let behind = false;
    const save = async (note: WaitingNote) => {
      const blocked = new Set<string>();
      for (;;) {
        const next = plan(note, isLive, blocked);
        if (next.text === null) {
          settled.push(kept(note, next.record));
          return;
        }
        const answer = await links.save({ ...kept(note, next.record), base, losses, tip, text: next.text, targets: next.targets }).catch(() => null);
        if (answer?.saved === true) {
          done.notes += 1;
          done.links += next.changed;
          if (answer.path !== undefined) onRewritten?.(answer.path);
          return;
        }
        if (answer?.reason === "behind") behind = true;
        else if (answer?.reason === "readers" && answer.blocked?.some((path) => !blocked.has(path))) {
          // Access changed after it was judged here: those links are left alone, and the rest saved.
          for (const path of answer.blocked) blocked.add(path);
          continue;
        } else missed(note.key);
        return;
      }
    };
    const left = [...page.notes];
    await Promise.all(Array.from({ length: SAVES_AT_ONCE }, async () => {
      for (let note = left.shift(); note !== undefined && !behind; note = left.shift()) await save(note);
    }));
    if (settled.length > 0) for (const key of (await links.settle({ base, losses, notes: settled })).stale) missed(key);
  }
}
