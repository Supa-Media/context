/**
 * Bug report routing, the gateway's half (`docs/decisions/data-and-metrics/usage-source.md`, the bug sheet): after the
 * hourly usage sync has written `bug-reports.csv`, every report in it is handed to the workspace object as its
 * reference and its filed time, and nothing else. The object decides who holds the report's area and what each
 * mailbox line says (`workspaceStore/bugRoutes.js`); this file only carries those lines into the holder's own mailbox
 * note and sets `answered` on the sheet rows the object names.
 *
 * Why it is split this way: the sheet holds the team's own words (status, the person's channel), and the object
 * holds the routing ledger beside the notes. Sending only the reference and the time keeps every row value out of the
 * object's request and out of every ask, so an ask can never carry a report's text. The lines are written with the
 * same conditional write a sheet is (`writeOver`), so a person's edit to a mailbox note in between wins and the next
 * run merges over it, and a line that could not be written is handed back to the object (`bugs.failed`) so the next
 * run tries it again instead of losing it.
 *
 * Off unless the deployment sets `CONTEXT_BUG_ROUTING = "on"`. It never throws: a routing failure is a logged code,
 * and the sync that called it has already written its own rows.
 */

import mail from "../../../../../packages/shared/src/mail.cjs";
import { newNoteId } from "../../store/noteIdKeys.js";
import { readSheet, writeOver } from "./runParts.js";
import { BUG_SENDER, bugRoutingOn } from "../../workspaceStore/bugRoutes.js";
import { cellText, serializeSheet } from "../../sheets/csv.js";

/** The first text of a mailbox note the sync creates for a bot (the mail block is appended under it). */
const NOTE_TITLE = "# Mail from bug routing\n";
const MAIL_APP = "Context";

/** The sheet's instant as the sheets write one (`runUsage.js` `instant`): ISO, to the second, in UTC. */
const instant = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

async function textOf(object) {
  if (object === null || object === undefined) return "";
  if (typeof object.text === "function") return await object.text();
  return new TextDecoder().decode(new Uint8Array(await object.arrayBuffer()));
}

/**
 * The usage source's `bug_channels:` (`tex=Tex Worker, tex-group=Tex Worker`) as `{channel: holder}`: the triage owner of
 * each channel word, tried when a report names no area. Lower-case channel words; a malformed entry is dropped.
 */
export function parseBugChannels(text) {
  const out = {};
  for (const entry of String(text ?? "").split(",")) {
    const at = entry.indexOf("=");
    const channel = entry.slice(0, at).trim().toLowerCase();
    const holder = entry.slice(at + 1).trim();
    if (at > 0 && /^[a-z0-9_-]{1,40}$/.test(channel) && holder !== "" && holder.length <= 80) out[channel] = holder;
  }
  return out;
}

/** The usage source's `bug_readers:` (`Steve Jobs, Tex Worker`): holders named to read a sheet the team's bots cannot open. */
export function parseBugReaders(text) {
  return String(text ?? "").split(",").map((name) => name.trim()).filter((name) => name !== "" && name.length <= 80);
}

/** The line as a mail line appended to `text`, or null when it cannot be. */
function withLine(text, line) {
  const applied = mail.appendMail(text, { at: line.at, from: BUG_SENDER, app: MAIL_APP, to: line.to, mailKind: line.mailKind, text: line.text, replyTo: line.replyTo ?? undefined });
  if (applied.error) return null;
  // Changes apply from the end, so each one's offsets are still the text's.
  let next = text;
  for (const change of [...applied.changes].sort((a, b) => b.from - a.from)) next = next.slice(0, change.from) + change.insert + next.slice(change.to);
  return next;
}

/** What the object handed back to copy behind it, put into the bucket as a save's are (`workspaceRouting.js`). */
async function copyBehind(store, answer) {
  for (const write of Array.isArray(answer?.writes) ? answer.writes : []) await store.put(write.key, write.body);
  for (const key of Array.isArray(answer?.deletes) ? answer.deletes : []) if (typeof key === "string") await store.delete(key);
}

/**
 * The line appended in the workspace object, read and saved through the note's editing history. → true or false when
 * the object held the note, null when it does not (a workspace not on its object yet).
 */
async function appendInObject({ client, store, path, key, line, now }) {
  const noteId = /^notes\/([0-9a-f-]{36})\.md$/.exec(key)?.[1] ?? null;
  if (noteId === null || typeof client.collab?.read !== "function" || typeof client.collab?.replace !== "function") return null;
  const read = await client.collab.read({ path, key, noteId, start: true });
  await copyBehind(store, read);
  if (read?.served !== true) return read?.reason === "not_held" ? null : false;
  const doc = read.collaboration;
  if (typeof doc?.text !== "string" || typeof doc.etag !== "string") return false;
  const next = withLine(doc.text, line);
  if (next === null) return false;
  const saved = await client.collab.replace({ path, key, noteId, expectedEtag: doc.etag, text: next, record: { at: now } });
  await copyBehind(store, saved);
  return saved?.served === true && !saved.error;
}

/**
 * The mailbox note a line goes to, made if it is not there yet, then the line appended to it as a mail line. → true
 * when the line is written, false otherwise (the caller hands it back to the object).
 */
export async function appendRoutedLine({ client, store, workspaceId, armedBy, reader, line, now }) {
  try {
    const found = (await client.rows.lookup({ paths: [line.path], ...reader }))?.rows?.[0] ?? null;
    let key = found?.found === true && typeof found.key === "string" ? found.key : null;
    if (key === null) {
      const noteId = newNoteId(now);
      key = `notes/${noteId}.md`;
      const answer = await client.collab.create({ workspaceId, path: line.path, noteId, key, text: NOTE_TITLE, tier: "team", at: now });
      if (answer?.served !== true || typeof answer.etag !== "string") return false;
    }
    // Through the note's editing history in the workspace object, as every mail send is (`tools/notes/mail.js`): a
    // line put under the note as bytes alone was indexed for orient but was not in its mail, and the next save made
    // through the history dropped it, so its thread could not be answered and its row never marked (2026-12-08:
    // t_og5u, t_ig9b, t_9dtw). A workspace whose notes are not in its object yet is written as before.
    const inObject = await appendInObject({ client, store, path: line.path, key, line, now });
    if (inObject !== null) return inObject;
    const current = await store.get(key);
    const next = withLine(await textOf(current), line);
    if (next === null) return false;
    const wrote = await writeOver({ store, client, workspaceId, armedBy, path: line.path, key, current, next, now, details: { from: "bug routing" } });
    return wrote === null;
  } catch {
    return false;
  }
}

/**
 * Sets `answered` (ISO, only where the cell is empty) on each named row of the sheet, and writes the sheet once over
 * the version read. → the number of rows set (0 when none, or when the sheet was not written).
 */
async function setAnswered({ store, client, workspaceId, armedBy, sheetPath, sheetKey, answered, now }) {
  const sheet = await readSheet(store, sheetKey, sheetPath);
  if (sheet.result) return 0;
  if (!sheet.sheet.columns.some((column) => column.name === "answered")) return 0;
  const when = new Map();
  for (const entry of answered) {
    const ms = Date.parse(entry?.at);
    if (typeof entry?.ref === "string" && Number.isFinite(ms)) when.set(entry.ref, instant(ms));
  }
  let set = 0;
  for (const row of sheet.sheet.rows) {
    const stamp = when.get(cellText(row.reference).trim());
    if (stamp === undefined || cellText(row.answered).trim() !== "") continue;
    row.answered = stamp;
    set += 1;
  }
  if (set === 0) return 0;
  const next = serializeSheet({ columns: sheet.sheet.columns, rows: sheet.sheet.rows });
  const wrote = await writeOver({ store, client, workspaceId, armedBy, path: sheetPath, key: sheetKey, current: sheet.current, next, now, details: { answered: set, from: "bug routing" } });
  return wrote === null ? set : 0;
}

/**
 * Routes the bug sheet's reports, once, after the usage sync wrote it. `reader` is the owner's reader the sync
 * already judged; `area` is the usage source's `bug_area` (or null). → `{ outcome, sent, failed, answered }`:
 * `off` (flag unset, nothing read or sent), `not_served` (the object did not answer, or the sheet could not be read),
 * or `ok`.
 */
export async function routeBugReports({ env, client, store, workspaceId, armedBy, reader, sheetPath, sheetKey, area, channels = null, readers = null, now = Date.now() }) {
  const none = { sent: 0, failed: 0, answered: 0 };
  if (!bugRoutingOn(env)) return { outcome: "off", ...none };
  try {
    const sheet = await readSheet(store, sheetKey, sheetPath);
    if (sheet.result) {
      console.log(JSON.stringify({ event: "bug_routing_sheet_unread" }));
      return { outcome: "not_served", ...none };
    }
    // The channel word leaves the sheet only when the owner listed it in `bug_channels:` (a word the owner wrote, never a
    // person's): any other row value stays in the sheet.
    const listed = new Set(Object.keys(channels ?? {}));
    const reports = sheet.sheet.rows.map((row) => {
      const channel = cellText(row.channel).trim().toLowerCase();
      return {
        ref: cellText(row.reference).trim(),
        filed: Date.parse(cellText(row.filed)),
        answered: cellText(row.answered).trim() !== "",
        ...(listed.has(channel) ? { channel } : {}),
      };
    });
    const answer = await client.bugs.route({ sheet: sheetPath, area: area || null, reports, channels, readers });
    if (answer?.served !== true) return { outcome: "not_served", ...none };

    let sent = 0;
    const failures = [];
    for (const line of Array.isArray(answer.lines) ? answer.lines : []) {
      if (await appendRoutedLine({ client, store, workspaceId, armedBy, reader, line, now })) sent += 1;
      else failures.push({ ref: line.ref, stage: line.stage });
    }
    if (failures.length > 0) {
      try {
        await client.bugs.failed({ lines: failures });
      } catch {
        // Said by code only: the object still counts those lines as sent until the next hand-back reaches it.
        console.log(JSON.stringify({ event: "bug_routing_handback_failed", lines: failures.length }));
      }
    }

    const answered = Array.isArray(answer.answered) ? answer.answered : [];
    const setCount = answered.length > 0 ? await setAnswered({ store, client, workspaceId, armedBy, sheetPath, sheetKey, answered, now }) : 0;
    console.log(JSON.stringify({ event: "bug_routing_done", sent, failed: failures.length, answered: setCount }));
    return { outcome: "ok", sent, failed: failures.length, answered: setCount };
  } catch {
    // A routing failure is a code, never a reason the sync fails: its rows were written before this ran.
    console.log(JSON.stringify({ event: "bug_routing_failed" }));
    return { outcome: "not_served", ...none };
  }
}
