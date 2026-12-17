/**
 * `mail_archive { areas: true }`: every area's old mail moved out of the area (Dev2, 2026-12-16: "people shouldnt be
 * mailing to an area anymore, just to project mail, direct mail or a group"; `mail/areaMail.js`). Run as the other
 * mail moves run (owner only, dry run by default, one gateway request's share of notes per call, a note done passed
 * over). For each area mail note that still holds mail:
 *
 *   1. it is read, and each open thread planned where it would be written today: two bots to their pair note, three or
 *      more to a group named after the thread's topic (`planAreaMove`); a seat's name counts as the bot holding it, and
 *      the area's holder is the other side of a thread with one bot in it;
 *   2. its whole text is kept in the archive, `archive/mail-<yyyy>-<mm>/<same path>`, merged with any copy an earlier
 *      archive run left there (every line kept once), at the note's own visibility or narrower, and read back;
 *   3. each target note is made (at `team` only where the area note is `team`), what the object keeps about the moved
 *      threads is moved to it (`ws.mail.adopt` with `threads`: asks, obligations, references, marks), the threads' lines
 *      are written in time order, so each keeps its id and every `[re …]` its opener, and it is read back;
 *   4. only then is the area note rewritten to a pointer (where its threads went, where its history is, how to write
 *      now), against the version read in step 1, keeping the lines of any thread that had no second bot to go to.
 *
 * Each write goes through `toolWriteNote` with `mailOwn`. One activity entry per run carries the counts, never a path or
 * a word.
 */

import mail from "../../../../packages/shared/src/mail.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import mailRoles from "../../../../packages/shared/src/mailRoles.cjs";
import { recordChange } from "../activity/record.js";
import { archiveRootFor } from "../mail/archive.js";
import { areaOfAreaMail, areaPointerText, planAreaMove } from "../mail/areaMail.js";
import { seatMailName } from "../mail/boundBot.js";
import { mergeMail, pairNoteText } from "../mail/botPairs.js";
import { groupMembersOf, groupNoteText } from "../mail/botGroups.js";
import { nextGroupPath } from "../mail/mailSplit.js";
import { botCards } from "./notes/botCards.js";
import { readNote, refusalOf } from "./mailArchive.js";
import { treeKeys } from "./mailBotPairs.js";
import { servedListingStore } from "../tree/served.js";
import { toolWriteNote } from "./notes/write.js";
import { toolError, toolText } from "./results.js";

const { parseMail, stripMail } = mail;
const { cardByMailName, cardMailName, findBotCard } = botFolders;
const { holderOfArea } = mailRoles;

export const DEFAULT_NOTES = 20;
export const MAX_NOTES = 200;
/** Mail one run moves, in bytes of the notes' text, before it stops starting notes (the first note always runs). */
export const BYTE_BUDGET = 512 * 1024;
export const TIME_BUDGET_MS = 20_000;

const NOT_YOURS = "refused: only an owner of this workspace, from a connection with full access, can move its area mail. Nothing was changed.";
const ownerOf = (store, scope) => scope === "private" && store?.actor?.role === "owner" && store.actor.groupChat !== true;
const dayOf = (now) => new Date(now).toISOString().slice(0, 10);
const linesIn = (text) => parseMail(text).events.filter((event) => event.kind === "mail").length;
const hasMail = (text) => parseMail(text).events.length > 0;
const blockOf = (raws) => (raws.length ? `\`\`\`mail\n${raws.join("\n")}\n\`\`\`\n` : "");

function listed(store) {
  if (typeof store?.treeEntries === "function" || typeof store?.treeManifest !== "function") return store;
  const listing = servedListingStore(store);
  return Object.assign(Object.create(store), { treeEntries: () => listing.treeEntries() });
}

const DEFAULTS = {
  read: readNote,
  write: (store, scope, rules, overrides, args) => toolWriteNote(store, scope, rules, overrides, args, { mailOwn: true }),
  adopt: (store, path, from, options) => store?.objectMail?.adopt?.(path, from, options) ?? null,
  cards: (store) => botCards(listed(store)),
  entries: (store) => treeKeys(store),
  record: recordChange,
  now: () => Date.now(),
  clock: () => Date.now(),
};

/** The plain `key: value` lines of a note's front matter. */
export function frontMatterOf(text) {
  const match = /^---\n([\s\S]*?)\n---/.exec(typeof text === "string" ? text : "");
  const out = {};
  if (match === null) return out;
  for (const line of match[1].split("\n")) {
    const pair = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (pair) out[pair[1]] = pair[2].replace(/^["']|["']$/g, "").trim();
  }
  return out;
}

/** The bot mail name a card's holder line or a name stands for, or null. */
function botNameOf(cards, name) {
  if (typeof name !== "string" || name.trim() === "" || name.startsWith("@")) return null;
  const card = cardByMailName(cards, name) ?? findBotCard(cards, name)?.card ?? null;
  return card ? cardMailName(card) : null;
}

/** Every area folder's holder, as a bot mail name, and each seat's mail name for its holder (`seatMailName`). */
async function holdersOf(store, scope, rules, overrides, areas, cards, deps) {
  const holders = new Map();
  const seats = new Map();
  for (const area of areas) {
    const about = await deps.read(store, scope, rules, overrides, `${area}/about.md`);
    const holder = about.text === undefined ? null : botNameOf(cards, holderOfArea(frontMatterOf(about.text)));
    holders.set(area, holder);
    const seat = seatMailName(area);
    if (holder && seat) seats.set(seat, seats.has(seat) && seats.get(seat) !== holder ? null : holder);
  }
  return { holders, seats };
}

function firstText(target, from, on) {
  if (target.kind === "group") return groupNoteText({ id: target.id, name: target.name, members: target.members, from, on });
  return pairNoteText(target.members, { lines: [] }, { from, on });
}

async function noteFor(store, scope, rules, overrides, target, { from, on, visibility }, deps) {
  for (let tries = 0; tries < 10; tries += 1) {
    const note = await deps.read(store, scope, rules, overrides, target.path);
    if (note.error) return { skipped: `${target.path} ${note.error}` };
    if (!note.missing) {
      if (target.kind !== "group" || groupMembersOf(note.text).join(",") === target.members.join(",")) return { target, note };
      target = { ...target, path: nextGroupPath(target.path) };
      continue;
    }
    const made = await deps.write(store, scope, rules, overrides, { path: target.path, content: firstText(target, from, on), visibility, ...(visibility === "team" ? { confirm_team_publish: true } : {}), summary: target.kind === "group" ? `started the group ${target.name}` : "made this bot conversation" });
    if (made.isError) return { skipped: `${target.path} could not be made: ${refusalOf(made)}` };
  }
  return { skipped: `${target.path}: no free group name` };
}

/** Move one area mail note, or say why not. */
async function moveOne(store, scope, rules, overrides, path, { dryRun, now, botOf, holder }, deps) {
  const area = areaOfAreaMail(path);
  const row = { path, lines: 0 };
  const source = await deps.read(store, scope, rules, overrides, path);
  if (source.error) return { ...row, skipped: `the note ${source.error}` };
  if (source.missing || !hasMail(source.text)) return { ...row, skipped: "nothing left to move" };
  const plan = planAreaMove(source.text, { botOf, holder, now });
  // A pointer left by an earlier run, still holding only the threads it could not move, has nothing new to move.
  if (plan.targets.length === 0 && plan.closed === 0 && /^Areas take no mail since /m.test(source.text)) return { ...row, skipped: "nothing left to move" };
  row.lines = linesIn(source.text);
  row.bytes = source.text.length;
  row.open = plan.open;
  row.closed = plan.closed;
  row.targets = plan.targets.map((target) => ({ path: target.path, threads: target.threads.length, ...(target.kind === "group" ? { bots: target.members.length } : {}) }));
  if (plan.kept.length) row.kept = plan.kept;
  if (dryRun) return { ...row, wouldMove: true };

  const visibility = source.visibility === "team" ? "team" : "private";
  const on = dayOf(now);
  // 2. The whole text, kept in the archive (merged with a copy an earlier run left there).
  const archivePath = `${archiveRootFor(now)}${path}`;
  const archived = await deps.read(store, scope, rules, overrides, archivePath);
  if (archived.error) return { ...row, skipped: `the archive copy ${archived.error}` };
  const merged = archived.text === undefined ? null : mergeMail([archived.text, source.text]);
  const copy = merged === null ? source.text : `${stripMail(source.text).replace(/\s+$/, "")}\n\n${blockOf(merged.lines)}`;
  if (archived.text !== copy) {
    // Never wider than the note or a copy already there.
    const kept = archived.text === undefined ? visibility : archived.visibility === "team" && visibility === "team" ? "team" : "private";
    const put = await deps.write(store, scope, rules, overrides, { path: archivePath, content: copy, visibility: kept, ...(kept === "team" ? { confirm_team_publish: true } : {}), ...(archived.etag ? { expected_etag: archived.etag } : {}), summary: "archived this area mail note's history" });
    if (put.isError) return { ...row, skipped: `the archive copy could not be written: ${refusalOf(put)}` };
    const back = await deps.read(store, scope, rules, overrides, archivePath);
    if (back.error || back.missing || linesIn(back.text) !== linesIn(copy)) return { ...row, skipped: "the archive copy did not read back with every line; the note was left as it is", stop: true };
  }
  // 3. Each open thread into the note it goes to today.
  const done = [];
  for (const planned of plan.targets) {
    const found = await noteFor(store, scope, rules, overrides, planned, { from: [path], on, visibility }, deps);
    if (found.skipped) return { ...row, skipped: `${found.skipped}; the area note was left as it is, run again`, stop: done.length > 0 };
    const { target, note } = found;
    const adopted = await deps.adopt(store, target.path, [path], { threads: target.threads, rest: false });
    if (!adopted?.ok) return { ...row, skipped: `the open asks could not be moved (${adopted?.reason ?? "unserved"}); the area note was left as it is, run again`, stop: done.length > 0 };
    const into = mergeMail([note.text, blockOf(target.raws)]);
    const content = `${stripMail(note.text).replace(/\s+$/, "")}\n\n${blockOf(into.lines)}`;
    const written = await deps.write(store, scope, rules, overrides, { path: target.path, content, expected_etag: note.etag, summary: "moved area mail into this conversation" });
    if (written.isError) return { ...row, skipped: `${target.path} could not be written: ${refusalOf(written)}; run again`, stop: done.length > 0 };
    const back = await deps.read(store, scope, rules, overrides, target.path);
    if (back.error || back.missing || linesIn(back.text) !== into.count) return { ...row, skipped: `${target.path} did not read back with every line; the area note was left as it is`, stop: true };
    done.push(target.path);
  }
  row.targets = row.targets.map((each, index) => ({ ...each, path: done[index] ?? each.path }));
  // 4. The area note, a pointer.
  const title = /^# (.+)$/m.exec(source.text)?.[1]?.trim() || `Mail with ${area}`;
  const pointer = areaPointerText({ title, area, targets: done, archivePath, on, keptRaws: plan.keptRaws });
  const pointed = await deps.write(store, scope, rules, overrides, { path, content: pointer, expected_etag: source.etag, summary: "areas take no mail: this note's mail moved" });
  if (pointed.isError) return { ...row, moved: true, skipped: `${path} changed meanwhile and still holds its mail: run again to finish it` };
  return { ...row, moved: true };
}

export async function toolMailAreas(store, scope, rules, overrides, args = {}, deps = DEFAULTS) {
  const known = new Set(["areas", "dry_run", "limit"]);
  const unknown = Object.keys(args).filter((key) => !known.has(key));
  if (unknown.length) return toolError(`mail_archive with areas takes dry_run and limit, not ${unknown.join(", ")}.`);
  if (args.dry_run !== undefined && typeof args.dry_run !== "boolean") return toolError("dry_run is true (the default: count, write nothing) or false (move the mail).");
  if (args.limit !== undefined && (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > MAX_NOTES)) return toolError(`limit is how many notes one run moves, 1 to ${MAX_NOTES}.`);
  if (!ownerOf(store, scope)) return toolError(NOT_YOURS);
  if (typeof store?.objectMail?.adopt !== "function" && deps.adopt === DEFAULTS.adopt) return toolError("Not run: this workspace's notes have not moved into its workspace object yet. Nothing was changed.");
  const dryRun = args.dry_run !== false;
  const limit = args.limit ?? DEFAULT_NOTES;
  const now = deps.now();
  const started = deps.clock();
  const cards = await deps.cards(store);
  const entries = await Promise.resolve().then(() => deps.entries(store)).catch(() => null);
  if (!Array.isArray(entries) || entries.length === 0) return toolError("Not run: this workspace's notes could not be listed just now. Nothing was changed.");
  const notes = entries.filter((path) => areaOfAreaMail(path) !== null).sort();
  const { holders, seats } = await holdersOf(store, scope, rules, overrides, [...new Set(notes.map(areaOfAreaMail))], cards, deps);
  const botOf = (name) => {
    const named = botNameOf(cards, name);
    if (named) return named;
    return seats.get(String(name).toLowerCase()) ?? null;
  };

  const rows = [];
  let movedCount = 0;
  let bytes = 0;
  let left = 0;
  let stopped = null;
  for (const path of notes) {
    if (stopped === null && !dryRun) {
      if (movedCount >= limit) stopped = "limit";
      else if (movedCount > 0 && deps.clock() - started >= TIME_BUDGET_MS) stopped = "time";
      else if (movedCount > 0 && bytes >= BYTE_BUDGET) stopped = "size";
    }
    if (stopped !== null) {
      left += 1;
      continue;
    }
    let row;
    try {
      row = await moveOne(store, scope, rules, overrides, path, { dryRun, now, botOf, holder: holders.get(areaOfAreaMail(path)) ?? null }, deps);
    } catch (error) {
      row = { path, lines: 0, skipped: `not finished: a save failed (${String(error?.name ?? "Error").slice(0, 40)}); run again to go on` };
      stopped = "error";
    }
    if (row.stop) {
      stopped = "error";
      delete row.stop;
    }
    if (row.skipped === "nothing left to move") continue;
    rows.push(row);
    bytes += row.bytes ?? 0;
    if (row.moved) movedCount += 1;
  }

  const done = rows.filter((row) => (dryRun ? row.wouldMove : row.moved));
  const targets = new Map();
  for (const row of done) for (const target of row.targets ?? []) targets.set(target.path, target.bots ?? 2);
  const totals = {
    notes: done.length,
    lines: done.reduce((sum, row) => sum + row.lines, 0),
    openThreads: done.reduce((sum, row) => sum + (row.open ?? 0), 0),
    keptThreads: done.reduce((sum, row) => sum + (row.kept?.length ?? 0), 0),
    pairNotes: [...targets.values()].filter((bots) => bots === 2).length,
    groupNotes: [...targets.values()].filter((bots) => bots > 2).length,
    skipped: rows.filter((row) => row.skipped).length,
  };
  if (!dryRun) {
    await deps.record(store, "mail_archive", scope, [], { area_notes: totals.notes, lines: totals.lines, open_threads: totals.openThreads, kept: totals.keptThreads, skipped: totals.skipped, left, team_visible: false }).catch(() => {});
  }
  const answer = { served: true, dryRun, areas: true, notes: rows.map(({ bytes: _bytes, ...row }) => row), totals, ...(left ? { left, stopped } : stopped ? { stopped } : {}) };
  const head = dryRun
    ? `Dry run, nothing written: ${totals.notes} area mail note${totals.notes === 1 ? "" : "s"} (${totals.lines} lines) would move out of their areas. Their ${totals.openThreads} open threads would go to ${totals.pairNotes} bot pair notes and ${totals.groupNotes} group notes; ${totals.keptThreads} have no second bot and would stay, named below. Every note's whole text would be kept in the archive. Run it with args { areas: true, dry_run: false } to move them.`
    : `Moved ${totals.notes} area mail note${totals.notes === 1 ? "" : "s"} (${totals.lines} lines): ${totals.openThreads} open threads into ${totals.pairNotes} bot pair notes and ${totals.groupNotes} group notes, each note's whole text into the archive, and each area note is now a pointer.`;
  const more = [
    ...(totals.skipped ? [`${totals.skipped} skipped or not finished (each says why below).`] : []),
    ...(left ? [`${left} notes are left for the next run: call it again with the same args to go on.`] : []),
  ];
  return toolText(`${[head, ...more].join(" ")}\n\n${JSON.stringify(answer, null, 2)}`);
}
