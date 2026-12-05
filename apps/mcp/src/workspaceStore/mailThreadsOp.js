/**
 * The open threads in the agent mail under some folders, answered by the workspace object that holds the notes
 * (`projects/mail-threading/about.md`, draft 3 §3), for an area's view and the org view.
 *
 *   `ws.mail.threads { prefixes: ["areas/devops/mail/", …], all? }` → `{ served, notes: [{ path, folder, threads }] }`
 *
 * Each prefix is a mail folder (`<folder>/mail/`); only the notes directly in it are read. Each thread is as
 * `texShared/mailThreads.cjs` reads it, closed ones left out unless `all`. A note the reader may not open still
 * counts (Q5, Sayo, 2026-12-02: Option B): it comes back with `path: null` and its threads with no topic, no excerpt
 * and no names, only their state and times, so waits and totals stay true and nothing private is said. A sealed
 * note never appears: its text is not mail here.
 */

import mail from "../../../../packages/shared/src/mail.cjs";
import mailThreads from "../../../../packages/shared/src/texShared/mailThreads.cjs";
import fileKinds from "../../../../packages/shared/src/fileKinds.cjs";
import { isWorkspaceObjectKey } from "./api.js";
import { isArchivedPath } from "../mail/archive.js";

const { parseMail } = mail;
const { threadsOf } = mailThreads;
const { isNotePath } = fileKinds;

/** The most mail folders one ask names, and the most notes it reads: an org of a few hundred areas. */
export const MAX_PREFIXES = 400;
export const MAX_NOTES = 2000;

const PREFIX = /^(?:[^/]+\/)*mail\/$/;
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** Whether `prefixes` is a list this op answers; the reason it isn't, otherwise. */
export function prefixesProblem(prefixes) {
  if (!Array.isArray(prefixes) || prefixes.length === 0 || prefixes.length > MAX_PREFIXES) return `prefixes is a list of 1 to ${MAX_PREFIXES} mail folders`;
  if (!prefixes.every((prefix) => typeof prefix === "string" && prefix.length <= 1024 && PREFIX.test(prefix))) return "each prefix is a mail folder ending in mail/";
  return null;
}

/**
 * Every mail folder in the workspace (`<folder>/mail/` holding at least one note), at most `MAX_PREFIXES`, for a read of all agent mail.
 * Archived mail (`archive/`, `mail/archive.js`) is never one: it is a record, never counted, scored or listed.
 */
export function mailFoldersOf(store) {
  const folders = new Set();
  for (const row of all(store.sql.exec("SELECT path FROM ws_rows WHERE gone = 0 AND kind = 'file' AND path LIKE '%mail/%' AND substr(path, 1, 8) != 'archive/' ORDER BY path"))) {
    const match = typeof row.path === "string" ? /^((?:[^/]+\/)*mail\/)[^/]+$/.exec(row.path) : null;
    if (match !== null && isNotePath(row.path) && !isArchivedPath(row.path)) folders.add(match[1]);
    if (folders.size >= MAX_PREFIXES) break;
  }
  return [...folders];
}

/** A thread as a reader who may not open its note sees it: how it stands and since when, nothing it says. */
const privateThread = (thread) => ({ id: null, kind: thread.kind, state: thread.state, since: thread.since, lastAt: thread.lastAt, auto: thread.auto, private: true });

/**
 * @param {{ sql: any, objects: { get: Function } }} store
 * @param {{ sees: (row: object) => boolean }} judge
 */
export function threadsUnder(store, judge, { prefixes, all: everything = false, now = Date.now() }) {
  const notes = [];
  let read = 0;
  // Archived mail is read by nobody's views: a prefix under `archive/` reads nothing.
  for (const prefix of [...new Set(prefixes)].filter((prefix) => !isArchivedPath(prefix))) {
    const rows = all(
      store.sql.exec("SELECT id, kind, path, storage_key FROM ws_rows WHERE gone = 0 AND kind = 'file' AND substr(path, 1, ?) = ? ORDER BY path", prefix.length, prefix),
    ).filter((row) => typeof row.path === "string" && !row.path.slice(prefix.length).includes("/") && isNotePath(row.path));
    for (const row of rows) {
      if (read >= MAX_NOTES) return { notes, truncated: true };
      if (typeof row.storage_key !== "string" || !isWorkspaceObjectKey(row.storage_key)) continue;
      const found = store.objects.get(row.storage_key, {});
      if (found?.body === undefined || found?.body === null) continue;
      read += 1;
      const threads = threadsOf(parseMail(new TextDecoder().decode(found.body)).events, now).filter((thread) => everything || thread.state !== "closed");
      if (threads.length === 0) continue;
      const shaped = { id: row.id, kind: row.kind, path: row.path, storageKey: row.storage_key };
      // The folder is the asker's own prefix, never more than it named, so a private note is counted for its area.
      if (judge.sees(shaped)) notes.push({ path: row.path, folder: prefix, threads });
      else notes.push({ path: null, folder: prefix, threads: threads.map(privateThread) });
    }
  }
  return { notes, truncated: false };
}
