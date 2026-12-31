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

import { isEncryptedNote } from "../noteEncryption";
import { canSee, effectiveVisibility, isPlumbing, narrowerVisibility } from "../privacy";
import type { Clearance } from "../clearance";
import type { PrivacyState } from "../fileOps/privacyState";
import type { LinksInObject, MoveRow } from "./movedLinks";
import { TRASH, UNSURE, linkCounts, linkState, moveReplay, readFrom, readerReaches, recordFromWire, recordToWire, settleNote, under } from "../../../../mcp/src/moves/linkReplay.js";
import { linkTargetOf, parseLinks } from "../../../../mcp/src/links.js";
import { resolveLink } from "@context/shared/src/links";
import { movedAreas, namedAreas } from "../../../../mcp/src/moves/areaLines.js";
import { ruleVisAtRows } from "../../../../mcp/src/moves/ruleHistory.js";
import { isNotePath, withoutTextExtension } from "@context/shared/src/fileKinds.cjs";

export type Pair = { from: string; to: string };
type Rewrite = (text: string) => { text: string; changed: number } | null;
/** What became of one note: links changed (0 for none), or `null` where it has to be tried again. */
/** What the rewriter knows: every note's basename after the move, and the renames it applied. */
export type RewriteContext = { names?: ReadonlyMap<string, string[]>; renames?: ReadonlyMap<string, string> };
export type SaveNames = (path: string, rewrite: Rewrite, context?: RewriteContext) => Promise<number | null>;

const TRIES = 3;

/** Where each pair's note is now, kept up with the log as a repair reads it. */
export function pairsNow(pairs: readonly Pair[], movedOn: readonly string[], queuedAt?: number) {
  // Moved on by a later entry: the log that said where may be gone, so nothing is said of it here.
  const gone = new Set(movedOn);
  const at = new Map<string, string>();
  const pairTo = new Map<string, string>();
  for (const { from, to } of pairs) if (from !== to && !gone.has(to)) { at.set(from, to); pairTo.set(from, to); }
  let tip: number | null = null;
  // Pairs whose move the log never held, by the name they left: made before it began, so no link is followed for them.
  const unlogged = new Set<string>();
  // Pairs the visible log cannot place once it has emptied: only the object knows whether it held and emptied the move,
  // or never held it. Asked when the log is next read (`beforeLog`), never guessed from comparing two clocks.
  const unknown = new Map<string, string>();
  let earlyByClock = false;

  /** The place a pair's note went to, by a log that may hold the pair's own move. */
  const first = (rows: readonly MoveRow[], base: number, started?: number) => {
    const replay = moveReplay(rows as never);
    // For an object older than this change, which does not answer whether it held a move (`logged`): a logged move
    // is one the log held and emptied, and an empty log (base === 0) says so by itself. Otherwise compare the queue
    // time with the log's start, as best the two clocks allow.
    let early = base === 0;
    if (!early && queuedAt !== undefined && typeof started === "number" && Number.isFinite(started) && started > 0) {
      early = queuedAt <= started;
    }
    earlyByClock = early;
    for (const [from, to] of at) {
      const away = rows.filter((row) => under(from, row.from));
      const own = away.filter((row) => !row.lost && row.to !== null && row.to + from.slice(row.from.length) === to);
      // Moved off that name and never to this one, or more than once: two notes, or moves the object heard of as one.
      const here = away.length === 0 ? replay.forward(to, base) : own.length === 1 && away.length === 1 ? replay.forward(to, own[0]!.seq) : null;
      set(from, here);
      if (away.length === 0) {
        // A log that never emptied shows every move it held: absence from it means the move came before it began.
        if (base === 0) unlogged.add(from);
        else unknown.set(from, pairTo.get(from) ?? to);
      }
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
     * stands at the old name now: a link there may be that note's. Asks the object, in the same call, whether it ever
     * held each candidate's move (in its log or one it emptied): a move it held is not from before the log.
     */
    async beforeLog(links: LinksInObject): Promise<Map<string, string>> {
      const ask = [...at].filter(([from, to]) => from !== to && (unknown.has(from) || unlogged.has(from)));
      if (ask.length === 0 || tip === null) {
        unknown.clear();
        return new Map();
      }
      const answer = await links.live({
        at: tip,
        paths: ask.map(([from]) => from),
        to: ask.map(([from, to]) => unknown.get(from) ?? pairTo.get(from) ?? to),
      });
      const logged = Array.isArray(answer?.logged) ? answer.logged : null;
      for (let index = 0; index < ask.length; index += 1) {
        const [from] = ask[index]!;
        if (!unknown.has(from)) continue;
        // A move the log held and emptied is not from before the log. An object that did not answer `logged`, or
        // answered that it cannot know (null: its history of emptied rows is missing or pruned), falls back to the
        // clock comparison this change replaces.
        const said = logged !== null ? logged[index] : undefined;
        const wasLogged = typeof said === "boolean" ? said : !earlyByClock;
        if (wasLogged) unlogged.delete(from);
        else unlogged.add(from);
      }
      unknown.clear();
      if (!Array.isArray(answer?.live)) return new Map();
      const early = ask.filter(([from], index) => answer.live[index] === false && unlogged.has(from));
      return new Map(early);
    },
  };
}

/** Saves a note's rewritten names through the object, or not at all when anything it was judged by has changed. */
export function saveNames(links: LinksInObject, pairs: ReturnType<typeof pairsNow>, onRewritten?: (path: string) => void, privacy: { clearance?: Clearance; rules?: () => Promise<PrivacyState> } = {}): SaveNames {
  const ruleAtFor = (ruleVis: { kind: string; path: string; rv: number; vis: string; active?: number }[] | undefined) => {
    if (!Array.isArray(ruleVis)) return null;
    return (path: string, rv: number): { vis: string; rv: number } | null => ruleVisAtRows(ruleVis, path, rv);
  };
  return async (path, rewrite, context = {}) => {
    for (let attempt = 0; attempt < TRIES; attempt += 1) {
      let page = await links.waiting({ of: [path], since: pairs.since(), withRows: false });
      if (page.served !== true || page.behind === true) return null;
      // One of the notes went somewhere else: every name is worked out again, on the next pass.
      if (pairs.follow(page)) return null;
      let note = page.notes[0];
      if (note === undefined || isEncryptedNote(note.text)) return 0;
      const next = rewrite(note.text);
      if (next === null) return 0;
      let pageRules = page as { rulesVersion?: number | null; ruleVis?: { kind: string; path: string; rv: number; vis: string; active?: number }[]; rowsOmitted?: boolean; rowsCut?: boolean };
      const wire = recordFromWire(note.record as never);

      // Every link the rewrite actually changed, bare names included: the names pass writes `[[bar]]` and `[f](bar.md)`
      // for a uniquely-named rename, not only a rooted path. Resolve each to the note it names, then judge it.
      const beforeLinks = parseLinks(note.text);
      const afterLinks = parseLinks(next.text);
      if (beforeLinks.length !== afterLinks.length) return 0;
      const changed = new Set<string>();
      const lineage = new Set<string>([note.path]);
      const resolveName = (name: string): string | null => {
        const found = new Set([...pairs.renames().values()]);
        const candidates = [...found].filter((candidate) => {
          const basename = candidate.slice(candidate.lastIndexOf("/") + 1);
          return (isNotePath(candidate) ? withoutTextExtension(basename) : basename) === name;
        });
        return candidates.length === 1 ? candidates[0]! : null;
      };
      for (let index = 0; index < beforeLinks.length; index += 1) {
        const was = beforeLinks[index]!;
        const now = afterLinks[index]!;
        if (was.kind !== now.kind) return 0;
        if (was.target === now.target) {
          const unchanged = linkTargetOf(now as never, note.path) as { kind: string; path?: string } | null;
          if (unchanged?.kind === "path" && typeof unchanged.path === "string") lineage.add(unchanged.path);
          continue;
        }
        const resolved = linkTargetOf(now as never, note.path) as { kind: string; path?: string; name?: string } | null;
        if (resolved === null) continue;
        let target: string | null = null;
        if (resolved.kind === "path") target = resolved.path ?? null;
        else if (resolved.kind === "name") {
          if (context.names !== undefined) target = (resolveLink(now as never, note.path, context.names as never, { strict: true }) as string | null) ?? null;
          if (target === null && resolved.name !== undefined) target = resolveName(resolved.name);
        }
        // A changed link whose new target cannot be told is never saved.
        if (typeof target !== "string" || target === "") return 0;
        changed.add(target);
        lineage.add(target);
      }
      // An area's `area:` line or `works_in` entries follow the area's moved front note; they are references too.
      if (next.text !== note.text) {
        const areaRenames = context.renames ?? pairs.renames();
        if (areaRenames.size > 0) {
          const beforeAreas = namedAreas(note.text);
          const afterAreas = namedAreas(next.text);
          if (beforeAreas.size > 0 && afterAreas.size > 0) {
            for (const area of movedAreas(areaRenames)) {
              if (!beforeAreas.has(area.from) || !afterAreas.has(area.to)) continue;
              changed.add(area.note);
              lineage.add(area.note);
            }
          }
        }
      }
      for (const key of wire.links.keys()) {
        const held = readFrom(key, note.path);
        if (typeof held === "string") lineage.add(held);
      }
      // A note whose links are all left alone (flag 2) never has a bare or area reference rewritten either.
      if (wire.flag === 2 && changed.size > 0) return 0;

      // The names pass asks for only the rows carrying the note and its link targets, bounded and cut-marked.
      if (pageRules.rowsOmitted === true) {
        const second = await links.waiting({ of: [path], since: pairs.since(), lineage: [...lineage] });
        if (second.served !== true || second.behind === true) return null;
        if (pairs.follow(second)) return null;
        const same = second.notes[0];
        if (same === undefined || second.tip !== page.tip || second.base !== page.base || second.losses !== page.losses || same.etag !== note.etag || same.rev !== note.rev) return null;
        if ((second as { rowsCut?: boolean }).rowsCut === true) return null;
        page = second;
        pageRules = second as typeof pageRules;
        note = same;
      }

      let waits = false;
      let reaches: (target: string, seen?: unknown) => boolean = () => true;
      let visibilityOf: (target: string) => string = () => "team";
      let readerVisibility = "team";
      let state: PrivacyState | null = null;
      if (privacy.clearance && typeof privacy.rules === "function") {
        state = await privacy.rules();
        if (state.invalid) return null;
        const sees = (target: string) => canSee(target, privacy.clearance!.scope, state!.rules, state!.overrides, privacy.clearance!.names);
        const visibility = (target: string) => effectiveVisibility(target, state!.rules, state!.overrides);
        visibilityOf = visibility;
        readerVisibility = visibility(note.path);
        reaches = (target, seen) => sees(target) && readerReaches(readerVisibility, visibility(target), typeof seen === "string" ? seen : null);
      }
      const rows = page.rows as MoveRow[];
      const replay = moveReplay(rows as never);
      const ruleAt = ruleAtFor(pageRules.ruleVis);
      const settled = settleNote({
        place: note.path,
        note: wire,
        text: note.text,
        replay,
        tip: page.tip,
        live: () => ((waits = true), false),
        reaches,
        rulesVersion: pageRules.rulesVersion ?? null,
        ruleAt,
      });
      // A path in it waits too, for a move made just now: that is followed first.
      if (waits) return null;
      const before = linkCounts(note.text);
      const after = linkCounts(next.text);
      // A link already left alone stays as it is: the names pass may not rewrite its text to another target.
      const leftAlone = [...before.keys()].filter((key) => {
        const held = linkState(settled.record, key);
        return held.mark === true || typeof held.pin === "string";
      });
      if (leftAlone.some((key) => (after.get(key) ?? 0) < (before.get(key) ?? 0))) return 0;
      const written = [...after].filter(([key, count]) => count > (before.get(key) ?? 0)).map(([key]) => key as string);
      // The same text is already there and means another note, or nobody knows which: a second one would be lost in it.
      if (written.some((key) => { const state = linkState(settled.record, key); return state.mark === true || typeof state.pin === "string"; })) return 0;

      // A target the names pass has just written must be one this note's readers may open now, and one no private move
      // (its own or the linking note's, by move visibility or rule history) hides from them (rule 8).
      const isLegacyRow = (row: MoveRow) => row.vis === undefined && row.visMap === undefined;
      const allowedTarget = (target: string): boolean => {
        if (state === null) return true;
        if (!reaches(target, null)) return false;
        // A lost row that names the target or an ancestor of it leaves what became of it unsure.
        for (const row of rows) {
          if (row.lost !== true || typeof row.to !== "string") continue;
          if (target === row.to || target.startsWith(`${row.to}/`)) return false;
        }
        // Every move the target went through, from the retained log and the history of emptied logs: a target private,
        // token-only or unknown at any of them is never followed later (rule 8), however often it moved since.
        const chain = typeof replay.moves === "function" ? replay.moves(target, -1) : [];
        const bySeq = new Map(rows.map((row) => [row.seq, row]));
        const history: { seq: number; row: MoveRow; suffix: string }[] = [];
        for (let index = 0; index < chain.length; index += 1) {
          const move = chain[index]!;
          if (move.lost === true) return false;
          const row = bySeq.get(move.seq);
          if (row === undefined || typeof row.to !== "string") return false;
          // The note's own path just after this row (a folder row names a folder, not the note). Vis-map suffixes are
          // relative to that path, never to the final path once the note moved again.
          const atPath = (move as { after?: string }).after;
          if (typeof atPath !== "string") return false;
          if (atPath !== row.to && !atPath.startsWith(`${row.to}/`)) return false;
          const suffix = atPath === row.to ? "" : atPath.slice(row.to.length + 1).replace(/^\/+/, "");
          history.push({ seq: move.seq, row, suffix });
        }
        const seenAt = (entry: { row: MoveRow; suffix: string }): { vis: string; rv: number | null } | null => {
          const { row, suffix } = entry;
          if (under(row.to as string, TRASH) || isLegacyRow(row)) return null;
          const map = row.visMap && typeof row.visMap === "object" ? row.visMap : null;
          const rowVis = map !== null && Object.prototype.hasOwnProperty.call(map, suffix) ? map[suffix] : row.vis;
          return { vis: typeof rowVis === "string" && rowVis !== "" ? rowVis : "@#unknown", rv: row.rv ?? null };
        };
        for (const entry of history) {
          const seen = seenAt(entry);
          if (seen === null) continue;
          if (!readerReaches(readerVisibility, visibilityOf(target), seen.vis)) return false;
        }
        // Rule 8 is judged at every move of the linking note too: a target private then, by its move visibility or
        // the rules at that version, is not followed when it opens or moves later. The note's record may already be
        // numbered at the log's tip (the path repair settles it first), so judge every retained move of the note.
        const ownRows = typeof replay.moves === "function" ? replay.moves(note.path, -1) : [];
        for (const own of ownRows) {
          if (own.lost === true) return false;
          if (under(own.from, TRASH) || (typeof own.to === "string" && under(own.to, TRASH))) continue;
          // A legacy row predates move-row visibility and rule history: no rule lookup at version 0 (default private).
          if ((own as { legacy?: boolean }).legacy === true) continue;
          const ownRv = own.rv ?? (typeof ruleAt === "function" ? 0 : null);
          if (ownRv === null) continue;
          const earlyPath = typeof replay.back === "function" ? replay.back(target, own.seq) : target;
          if (earlyPath === UNSURE || typeof earlyPath !== "string") return false;
          let earlyVis: string | null = null;
          let earlyRv: number | null = null;
          for (const entry of history) {
            if (entry.seq > own.seq) break;
            const seen = seenAt(entry);
            if (seen === null) continue;
            if (earlyVis === null) { earlyVis = seen.vis; earlyRv = seen.rv; }
            else {
              earlyVis = earlyVis === "@#unknown" || seen.vis === "@#unknown" ? "@#unknown" : (narrowerVisibility(earlyVis as never, seen.vis as never) as string);
              if (seen.rv !== null && (earlyRv === null || seen.rv >= earlyRv)) earlyRv = seen.rv;
            }
          }
          let earlyRule: { vis: string; rv: number } | null = null;
          let ruleChecked = false;
          if (typeof ruleAt === "function") {
            earlyRule = ruleAt(earlyPath, ownRv);
            ruleChecked = true;
            if (earlyRule !== null && typeof earlyRule.vis === "string" && (earlyRv === null || earlyRule.rv >= earlyRv)) {
              earlyVis = earlyVis === null ? earlyRule.vis : (narrowerVisibility(earlyVis as never, earlyRule.vis as never) as string);
            }
          }
          if (earlyVis !== null && !reaches(earlyPath, earlyVis)) return false;
          // No rule history answered and the target's move visibility is unknown: fail closed.
          if (earlyVis === null && ruleChecked && earlyRule === null) return false;
        }
        return true;
      };
      for (const key of written) {
        const target = readFrom(key, note.path);
        if (target !== null && !allowedTarget(target)) return 0;
      }
      for (const target of changed) if (!allowedTarget(target)) return 0;

      const targets = [...new Set([...changed, ...written.map((key) => readFrom(key, note.path)).filter((target): target is string => target !== null)])];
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
