/**
 * One hourly run of the agent mail source (`projects/mail-threading/about.md`, the launch PR; decision in
 * `docs/decisions/data-and-metrics/mail-source.md`): how a workspace's agent mail threads, read from its own
 * workspace object and written into two sheets in a source folder (`source: mail`) only its owners can open. The four
 * mail metric notes read them: the share of messages that are threaded replies, the time an ask takes to be answered,
 * how long open asks have waited, and the share of refused sends fixed on the first retry.
 *
 * Every run asks again, as the usage source does: that the person who armed it is still an owner, that its about.md
 * still says `source: mail`, and that both sheets are owners only by both renderings. Then it reads every thread in
 * every mail folder (`ws.mail.threads { every: true, all: true }`) and today's ledger of bot sends (`ws.mail.tally`).
 *
 * No words, names, topics or note paths reach a sheet: a thread is an opaque id, its kind, whether it has a topic,
 * counts and times; a sender's row names the bot (as the roster already does to every member) and a count.
 */

import { frontMatterFields } from "./about.js";
import { mergeSynced } from "./keep.js";
import { sourceFolderOf } from "./run.js";
import { ownerReader } from "./runApp.js";
import { failed, noteAndDataFolder, noteText, openStoreFor, readSheet, sheetRowAt, stopped, writeOver } from "./runParts.js";
import { ownersOnly } from "./runUsage.js";

const LATER = "it will try again within the hour";
const MINUTE_MS = 60_000;

/** The two sheets: their file, key, date column, columns and how long each keeps its rows. */
export const MAIL_SHEETS = Object.freeze({
  threads: {
    file: "threads.csv",
    key: "id",
    date: "opened",
    keepDays: 90,
    columns: [
      { name: "id", type: "text" },
      { name: "opened", type: "date" },
      { name: "kind", type: "text" },
      { name: "threaded", type: "number" },
      { name: "replies", type: "number" },
      { name: "messages", type: "number" },
      { name: "state", type: "text" },
      { name: "answered", type: "date" },
      { name: "waited", type: "number" },
    ],
  },
  senders: {
    file: "senders.csv",
    key: "id",
    date: "day",
    keepDays: 90,
    columns: [
      { name: "id", type: "text" },
      { name: "day", type: "date" },
      { name: "sender", type: "text" },
      { name: "filed", type: "number" },
      { name: "refused", type: "number" },
      { name: "would_refuse", type: "number" },
      { name: "fixed", type: "number" },
      { name: "again", type: "number" },
    ],
  },
});

/** Whether the about.md says this is the agent mail source. */
export function isMailAbout(text) {
  return String(frontMatterFields(text).source ?? "").trim().toLowerCase() === "mail";
}

const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const instant = (iso) => {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z") : "";
};
const BOT = /^[a-z0-9][a-z0-9-]{0,79}$/;

/** A short opaque id for a thread: its note's row and its opener's time, hashed, so no path or name is written. */
async function threadId(note, opener) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${note}\n${opener}`)));
  return [...bytes.slice(0, 8)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * The rows of both sheets from what the object answered: `threads` as `ws.mail.threads` gives them (`{notes}`), and
 * `tally` as `ws.mail.tally` does for today.
 */
export async function mailRows({ notes, tally, now }) {
  const threads = [];
  for (const note of Array.isArray(notes) ? notes : []) {
    for (const thread of Array.isArray(note?.threads) ? note.threads : []) {
      const opened = instant(thread.at ?? thread.since);
      if (opened === "") continue;
      const replies = Number.isInteger(thread.replies) && thread.replies >= 0 ? thread.replies : 0;
      const waiting = thread.state === "waiting" && Number.isFinite(Date.parse(thread.since));
      threads.push({
        id: await threadId(`${note.folder ?? ""}${note.path ?? ""}`, `${opened} ${thread.id ?? ""}`),
        opened,
        kind: thread.kind === "ask" ? "ask" : "note",
        threaded: thread.topic ? "1" : "0",
        replies: String(replies),
        messages: String(replies + 1),
        state: ["open", "waiting", "answered", "closed"].includes(thread.state) ? thread.state : "open",
        answered: typeof thread.answeredAt === "string" ? instant(thread.answeredAt) : "",
        waited: waiting ? String(Math.max(0, Math.floor((now - Date.parse(thread.since)) / MINUTE_MS))) : "",
      });
    }
  }
  const day = dayOf(now);
  const bySender = new Map();
  for (const row of Array.isArray(tally) ? tally : []) {
    if (typeof row?.sender !== "string" || !BOT.test(row.sender)) continue;
    const held = bySender.get(row.sender) ?? { id: `${day}:${row.sender}`, day, sender: row.sender, filed: 0, refused: 0, would_refuse: 0, fixed: 0, again: 0 };
    held.filed += Number(row.filed) || 0;
    held.refused += Number(row.refused) || 0;
    held.would_refuse += Number(row.wouldRefuse) || 0;
    held.fixed += Number(row.fixed) || 0;
    held.again += Number(row.again) || 0;
    bySender.set(row.sender, held);
  }
  const senders = [...bySender.values()].map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, String(value)])));
  return { threads, senders };
}

/** Run the source. `deps` as `runUsageSource`'s: `{env, client, workspaceId, source: {noteId, armedBy}, now?, openStore?}`. */
export async function runMailSource(deps) {
  const { client, workspaceId, source } = deps;
  const now = typeof deps.now === "function" ? deps.now() : Date.now();

  const owner = await ownerReader(client, source.armedBy);
  if (owner.result) return owner.result;
  const { reader } = owner;

  const found = await noteAndDataFolder(client, reader, source.noteId, "its about.md");
  if (found.result) return found.result;
  const folder = sourceFolderOf(found.path, found.dataFolder);
  if (folder === null) return stopped("Stopped: its about.md is no longer in a source folder of the Data folder.");
  const about = await noteText(client, reader, found.path, "its about.md");
  if (about.result) return about.result;
  if (!isMailAbout(about.text)) return stopped("Stopped: its about.md no longer says source: mail.");

  const names = Object.keys(MAIL_SHEETS);
  const pathOf = Object.fromEntries(names.map((name) => [name, `${folder}/${MAIL_SHEETS[name].file}`]));
  const rowOf = {};
  for (const name of names) {
    const row = await sheetRowAt(client, reader, pathOf[name], `Make it with the columns ${MAIL_SHEETS[name].columns.map((c) => c.name).join(", ")}, owners only.`);
    if (row.result) return row.result;
    rowOf[name] = row.row;
  }

  let only;
  try {
    only = await ownersOnly(client, names.map((name) => pathOf[name]));
  } catch {
    return failed(`Context couldn't check who can see these sheets just now; ${LATER}.`);
  }
  if (only.unknown) return failed(`Context couldn't check who can see these sheets just now; ${LATER}.`);
  if (only.open) return stopped(`Stopped: ${only.open} can be opened by more than this workspace's owners. Make ${folder} owners only, then press Sync now.`);

  let threads;
  let tally;
  try {
    threads = await client.mail.threads({ every: true, all: true, ...reader });
    tally = await client.mail.tally({ since: Date.parse(`${dayOf(now)}T00:00:00Z`), ...reader });
  } catch {
    return failed(`Context couldn't read this workspace's agent mail just now; ${LATER}.`);
  }
  if (threads?.served !== true || tally?.served !== true) return failed(`Context couldn't read this workspace's agent mail just now; ${LATER}.`);

  const opened = await openStoreFor(deps, workspaceId, source.armedBy);
  if (opened.result) return opened.result;
  const { store } = opened;
  const rows = await mailRows({ notes: threads.notes, tally: tally.rows, now });
  let total = 0;
  for (const name of names) {
    const spec = MAIL_SHEETS[name];
    const sheet = await readSheet(store, rowOf[name].key, pathOf[name]);
    if (sheet.result) return sheet.result;
    const merged = mergeSynced({ path: pathOf[name], sheet: sheet.sheet.columns.length > 0 ? sheet.sheet : null, columns: spec.columns, incoming: rows[name], key: spec.key, dateColumn: spec.date, now, keepDays: spec.keepDays, handColumns: [], addedColumns: [], fillColumns: [] });
    if (!merged.ok) return failed(`Nothing more was written: ${merged.refused}.`);
    total += merged.rows;
    if (merged.text === sheet.text) continue;
    const wrote = await writeOver({ store, client, workspaceId, armedBy: source.armedBy, path: pathOf[name], key: rowOf[name].key, current: sheet.current, next: merged.text, now, details: { rows: merged.rows, added: merged.added, changed: merged.changed, from: "agent mail" } });
    if (wrote !== null) return wrote.result;
  }
  if (threads.truncated === true) return { outcome: "ok", rows: total, path: folder, said: "There was more agent mail than one run reads; the oldest notes past the limit weren't counted." };
  return { outcome: "ok", rows: total, path: folder };
}

