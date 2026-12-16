/**
 * `mail_archive { bot_pairs: true }`: every bot-to-bot conversation moved into its one note (`mail/botPairs.js`; Dev2,
 * 2026-12-16: "right now bot to bot lives in 2 places, causing issues, i'd like to migrate it so that it lives in one
 * place"). Before, bot A's mail to bot B sat in `bots/<owner>/<b>/mail/<a>.md` and B's answers in
 * `bots/<owner>/<a>/mail/<b>.md`; both now go to `inbox/mail/direct/bot-<a>--<b>.md`, and new lines land there on their own
 * (`notes/mailBotPair.js`).
 *
 * For each pair of bots with mail in either one's folder, run as `mail_archive` runs (owner only, dry run by default,
 * one gateway request's share of work per call, a pair done is passed over):
 *
 *   1. both halves are read; a half holding lines from a third bot is left where it is and named (a seat's note that
 *      shares a bot's name, `mail/boundBot.js` `seatNoteOf`, is not a pair's mail);
 *   2. the pair note is made, at `team` only where every half is `team` and `private` otherwise (never wider);
 *   3. the object moves what it keeps about the halves to the pair note: the bots' open asks and their states,
 *      obligations, references, the event log, and the marks that say what was already told (`ws.mail.adopt`);
 *   4. the merged mail is written: every line as written, ordered by time, so each thread keeps its id and each `[re …]`
 *      its opener, and read back (the same number of lines, or the run stops there);
 *   5. only then is each half rewritten to a pointer to the pair note, against the version read in step 1, so a line
 *      that lands meanwhile is never lost (the next run merges it).
 *
 * Each write goes through `toolWriteNote` with `mailOwn`, like the archive's, so history, facts, backup copy, search and
 * audit are those of any save. One activity entry per run carries the counts, never a path or a word.
 */

import mail from "../../../../packages/shared/src/mail.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { recordChange } from "../activity/record.js";
import { botFolderMail, botPairPath, mergeMail, pairNoteText, pointerText } from "../mail/botPairs.js";
import { botCards } from "./notes/botCards.js";
import { servedListingStore } from "../tree/served.js";
import { readNote, refusalOf } from "./mailArchive.js";
import { toolWriteNote } from "./notes/write.js";
import { toolError, toolText } from "./results.js";

const { parseMail } = mail;
const { cardByMailName, cardMailName } = botFolders;

export const DEFAULT_PAIRS = 20;
export const MAX_PAIRS = 200;
/** Mail one run merges, in bytes of the halves' text, before it stops starting pairs (the first pair always runs). */
export const BYTE_BUDGET = 768 * 1024;
export const TIME_BUDGET_MS = 20_000;

const NOT_YOURS = "refused: only an owner of this workspace, from a connection with full access, can move its bot mail. Nothing was changed.";
const ownerOf = (store, scope) => scope === "private" && store?.actor?.role === "owner" && store.actor.groupChat !== true;
const folderOf = (path) => path.slice(0, path.lastIndexOf("/"));
const dayOf = (now) => new Date(now).toISOString().slice(0, 10);

/**
 * `store`, able to list the whole tree. A tool call's store has no `treeEntries` of its own (orient's does), so without
 * this the run found no halves and no cards and moved nothing (the first run on a live workspace, 2026-12-16).
 */
function listed(store) {
  if (typeof store?.treeEntries === "function" || typeof store?.treeManifest !== "function") return store;
  const listing = servedListingStore(store);
  return Object.assign(Object.create(store), { treeEntries: () => listing.treeEntries() });
}

/** Every path in the workspace this reader may list, from the tree; null when it cannot be listed. */
export async function treeKeys(store) {
  const whole = listed(store);
  if (typeof whole?.treeEntries !== "function") return null;
  return (await whole.treeEntries()).map(({ key }) => key);
}

const DEFAULTS = {
  read: readNote,
  write: (store, scope, rules, overrides, args) => toolWriteNote(store, scope, rules, overrides, args, { mailOwn: true }),
  adopt: (store, path, from) => store?.objectMail?.adopt?.(path, from) ?? null,
  cards: (store) => botCards(listed(store)),
  entries: (store) => treeKeys(store),
  record: recordChange,
  now: () => Date.now(),
  clock: () => Date.now(),
};

/**
 * Every pair of bots with mail in one's folder for the other: `[{names: [a, b], halves: [paths]}]`, sorted. A note is a
 * half when its folder's card names one bot and its own name is another bot's mail name.
 */
export function pairsOf(paths, cards) {
  const byFolder = new Map();
  for (const card of cards ?? []) if (typeof card?.path === "string") byFolder.set(folderOf(card.path), cardMailName(card));
  const pairs = new Map();
  for (const path of paths) {
    const parts = botFolderMail(path);
    if (parts === null) continue;
    const folderBot = byFolder.get(parts.folder);
    if (!folderBot || folderBot === parts.name || cardByMailName(cards, parts.name) === null) continue;
    const pair = botPairPath(folderBot, parts.name);
    if (pair === null) continue;
    const held = pairs.get(pair) ?? { pair, names: [folderBot, parts.name].sort(), halves: [] };
    held.halves.push(path);
    pairs.set(pair, held);
  }
  return [...pairs.values()].map((each) => ({ ...each, halves: each.halves.sort() })).sort((p, q) => (p.pair < q.pair ? -1 : 1));
}

/** The bots, other than the pair's two, that wrote in a half: a half like that is not the pair's alone. */
function strangers(text, names, cards) {
  const senders = new Set(parseMail(text).events.filter((event) => event.kind !== "left").map((event) => event.from));
  return [...senders].filter((name) => !names.includes(name) && !name.startsWith("@") && cardByMailName(cards, name) !== null);
}

const linesIn = (text) => parseMail(text).events.filter((event) => event.kind === "mail").length;
const hasMail = (text) => parseMail(text).events.length > 0;

/** Merge one pair, or say why not: `{pair, halves, lines, merged | wouldMerge | skipped}`. */
async function mergeOne(store, scope, rules, overrides, { pair, names, halves }, { dryRun, now, cards }, deps) {
  const row = { pair, halves, lines: 0 };
  const read = [];
  for (const path of halves) {
    const source = await deps.read(store, scope, rules, overrides, path);
    if (source.error) return { ...row, skipped: `${path} ${source.error}` };
    if (source.missing || !hasMail(source.text)) continue;
    const others = strangers(source.text, names, cards);
    if (others.length) return { ...row, skipped: `${path} also holds mail from ${others.slice(0, 3).join(", ")}, so it is left where it is` };
    read.push({ path, ...source });
  }
  if (read.length === 0) return { ...row, skipped: "nothing left to move" };
  row.lines = read.reduce((sum, half) => sum + linesIn(half.text), 0);
  row.bytes = read.reduce((sum, half) => sum + half.text.length, 0);
  if (dryRun) return { ...row, wouldMerge: true };

  let target = await deps.read(store, scope, rules, overrides, pair);
  if (target.error) return { ...row, skipped: `the pair note ${target.error}` };
  if (target.missing) {
    const visibility = read.every((half) => half.visibility === "team") ? "team" : "private";
    const made = await deps.write(store, scope, rules, overrides, { path: pair, content: `# Mail between ${names[0]} and ${names[1]}\n`, visibility, ...(visibility === "team" ? { confirm_team_publish: true } : {}), summary: "made this bot conversation" });
    if (made.isError) return { ...row, skipped: `the pair note could not be made: ${refusalOf(made)}` };
    target = await deps.read(store, scope, rules, overrides, pair);
    if (target.error || target.missing) return { ...row, skipped: "the pair note could not be read back" };
  }
  // What the object keeps about the halves moves first, so writing the merged mail wakes nobody and drops nothing owed.
  const adopted = await deps.adopt(store, pair, read.map((half) => half.path));
  if (!adopted?.ok) return { ...row, skipped: `the open asks could not be moved (${adopted?.reason ?? "unserved"}); nothing was moved, run again` };
  const merged = mergeMail([target.text, ...read.map((half) => half.text)]);
  const written = await deps.write(store, scope, rules, overrides, { path: pair, content: pairNoteText(names, merged, { from: read.map((half) => half.path), on: dayOf(now) }), expected_etag: target.etag, summary: "merged both halves of this bot conversation" });
  if (written.isError) return { ...row, skipped: `the merged mail could not be written: ${refusalOf(written)}; run again` };
  const back = await deps.read(store, scope, rules, overrides, pair);
  if (back.error || back.missing || linesIn(back.text) !== merged.count) return { ...row, skipped: "the merged note did not read back with every line; the halves were left as they are", stop: true };
  const changed = [];
  for (const half of read) {
    const title = /^# (.+)$/m.exec(half.text)?.[1]?.trim() || `Mail with ${names.find((name) => !half.path.includes(`/${name}.md`)) ?? names[0]}`;
    const pointed = await deps.write(store, scope, rules, overrides, { path: half.path, content: pointerText(title, pair, dayOf(now)), expected_etag: half.etag, summary: "this bot conversation moved to its one note" });
    if (pointed.isError) {
      changed.push(half.path);
      continue;
    }
    // Read back: a half that still holds mail keeps taking lines (`mailBotPair.js` `stillHoldsMail`), so say so.
    const left = await deps.read(store, scope, rules, overrides, half.path);
    if (left.error || left.missing || hasMail(left.text)) return { ...row, merged: true, skipped: `${half.path} still holds its mail after the move; the run stopped`, stop: true };
  }
  if (changed.length) return { ...row, merged: true, skipped: `${changed.join(" and ")} changed meanwhile and still holds its mail: run again to finish it` };
  return { ...row, merged: true };
}

export async function toolMailBotPairs(store, scope, rules, overrides, args = {}, deps = DEFAULTS) {
  const known = new Set(["bot_pairs", "dry_run", "limit"]);
  const unknown = Object.keys(args).filter((key) => !known.has(key));
  if (unknown.length) return toolError(`mail_archive with bot_pairs takes dry_run and limit, not ${unknown.join(", ")}.`);
  if (args.dry_run !== undefined && typeof args.dry_run !== "boolean") return toolError("dry_run is true (the default: count, write nothing) or false (move the mail).");
  if (args.limit !== undefined && (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > MAX_PAIRS)) return toolError(`limit is how many pairs one run moves, 1 to ${MAX_PAIRS}.`);
  if (!ownerOf(store, scope)) return toolError(NOT_YOURS);
  if (typeof store?.objectMail?.adopt !== "function" && deps.adopt === DEFAULTS.adopt) return toolError("Not run: this workspace's notes have not moved into its workspace object yet. Nothing was changed.");
  const dryRun = args.dry_run !== false;
  const limit = args.limit ?? DEFAULT_PAIRS;
  const now = deps.now();
  const started = deps.clock();
  const cards = await deps.cards(store);
  const entries = await Promise.resolve().then(() => deps.entries(store)).catch(() => null);
  if (!Array.isArray(entries) || entries.length === 0) return toolError("Not run: this workspace's notes could not be listed just now. Nothing was changed.");
  const pairs = pairsOf(entries, cards);

  const rows = [];
  let mergedCount = 0;
  let bytes = 0;
  let left = 0;
  let stopped = null;
  for (const each of pairs) {
    if (stopped === null && !dryRun) {
      if (mergedCount >= limit) stopped = "limit";
      else if (mergedCount > 0 && deps.clock() - started >= TIME_BUDGET_MS) stopped = "time";
      else if (mergedCount > 0 && bytes >= BYTE_BUDGET) stopped = "size";
    }
    if (stopped !== null) {
      left += 1;
      continue;
    }
    let row;
    try {
      row = await mergeOne(store, scope, rules, overrides, each, { dryRun, now, cards }, deps);
    } catch (error) {
      row = { pair: each.pair, halves: each.halves, lines: 0, skipped: `not finished: a save failed (${String(error?.name ?? "Error").slice(0, 40)}); run again to go on` };
      stopped = "error";
    }
    if (row.stop) {
      stopped = "error";
      delete row.stop;
    }
    // A pair with nothing left (merged by an earlier run) is passed over and not listed.
    if (row.skipped === "nothing left to move") continue;
    rows.push(row);
    bytes += row.bytes ?? 0;
    if (row.merged) mergedCount += 1;
  }

  const done = rows.filter((row) => (dryRun ? row.wouldMerge : row.merged));
  const totals = { pairs: done.length, halves: done.reduce((sum, row) => sum + row.halves.length, 0), lines: done.reduce((sum, row) => sum + row.lines, 0), skipped: rows.filter((row) => row.skipped).length };
  if (!dryRun) {
    await deps.record(store, "mail_archive", scope, [], { bot_pairs: totals.pairs, halves: totals.halves, lines: totals.lines, skipped: totals.skipped, left, team_visible: false }).catch(() => {});
  }
  const answer = { served: true, dryRun, botPairs: true, pairs: rows.map(({ bytes: _bytes, ...row }) => row), totals, ...(left ? { left, stopped } : stopped ? { stopped } : {}) };
  const head = dryRun
    ? `Dry run, nothing written: ${totals.pairs} bot conversation${totals.pairs === 1 ? "" : "s"} (${totals.halves} notes, ${totals.lines} lines) would move into inbox/mail/direct/bot-<a>--bot-<b>.md. Run it with args { bot_pairs: true, dry_run: false } to move them.`
    : `Moved ${totals.pairs} bot conversation${totals.pairs === 1 ? "" : "s"} (${totals.halves} notes, ${totals.lines} lines) into inbox/mail/direct; each old note now points to its pair note.`;
  const more = [
    ...(totals.skipped ? [`${totals.skipped} skipped or not finished (each says why below).`] : []),
    ...(left ? [`${left} pairs are left for the next run: call it again with the same args to go on.`] : []),
  ];
  return toolText(`${[head, ...more].join(" ")}\n\n${JSON.stringify(answer, null, 2)}`);
}
