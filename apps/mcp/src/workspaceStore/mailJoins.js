/**
 * WHO JOINED A NOTE'S MAIL: an AI connection's mailboxes, kept in the workspace's own object beside the note (Dev,
 * 2027-01-01, SUPA-93: nothing but sign-in reads or writes the control plane). One row per name on a note: the
 * connection that joined, under which name, and how far it has read. Never a word of the mail.
 *
 * Here are the joins of an ordinary AI client or a managed bot. Those the control plane alone can judge stay with it
 * for now (`apps/convex/functions/noteMail.ts`): Tex's own, a background job's, a machine's, a seat's, a group chat's
 * and a bot helper's. So a name on a note is looked for in both, and `mail/joins.js` in the gateway is the one place
 * that asks both.
 *
 *   - `ws.mail.join {path, grantId, name, claim?}` → `{mailbox}` this connection's join under that name, `{taken: true}`
 *     another live connection's, `{free: true}` nobody's here. With `claim: {mailboxId, readThrough}` a free name is
 *     joined. A name only an ended connection holds is free.
 *   - `ws.mail.box {grantId, mailboxId, readThrough?}` → `{mailbox}` or `{mailbox: null}`; `readThrough` moves its read
 *     mark forward, never back.
 *   - `ws.mail.unjoin {path, grantId, name?}` → `{left: [names]}`: this connection's own joins on the note removed.
 *   - `ws.mail.handover {grantId, name, fromGrants}` → `{moved}`: a bot bound here as `name` takes over the joins its
 *     earlier logins or ended connections left under it.
 *
 * The gateway names the connection, always its own session's. Joining and leaving are judged as a read of the note is.
 * A mailbox is its own connection's wherever it is asked from: it answers with the path that connection joined at, and
 * with the note's present one only where this reader may see it; its mail is judged when it is read. The note is kept
 * by its row, so a renamed note's joins go with it.
 */

import { ACCESS_HOMES } from "./access.js";

export const MAIL_JOIN_OPS = Object.freeze({ JOIN: "ws.mail.join", BOX: "ws.mail.box", UNJOIN: "ws.mail.unjoin", HANDOVER: "ws.mail.handover" });
const OPS = new Set(Object.values(MAIL_JOIN_OPS));
export const isMailJoinOp = (op) => OPS.has(op);

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ws_mail_joins (
     mailbox_id TEXT PRIMARY KEY, note TEXT NOT NULL, path TEXT NOT NULL, name TEXT NOT NULL, grant_id TEXT NOT NULL, user_id TEXT,
     member INTEGER NOT NULL, read_through TEXT, at INTEGER NOT NULL, UNIQUE (note, name))`,
  `CREATE INDEX IF NOT EXISTS ws_mail_joins_name ON ws_mail_joins (name)`,
];
/** The most joins one hand-over moves, as the control plane's (`handOverBotJoins`). */
const MAX_HANDED_OVER = 500;
const MAX_EARLIER = 50;

const NAME = /^[a-z0-9][a-z0-9-]{0,23}$/;
const MAILBOX = /^mb_[a-z0-9]{8,32}(_[A-Za-z0-9-]{1,64})?$/;
const isGrant = (value) => typeof value === "string" && /^[A-Za-z0-9_:.-]{1,128}$/.test(value);
const isName = (value) => typeof value === "string" && NAME.test(value) && value !== "everyone";
const isTime = (value) => typeof value === "string" && value.length <= 40 && Number.isFinite(Date.parse(value));
const rowsOf = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const COLUMNS = "mailbox_id, note, path, name, grant_id, user_id, member, read_through";

/** The joins table over a Durable Object's `sql`. */
export function mailJoins(sql, { now = () => Date.now() } = {}) {
  for (const statement of SCHEMA) sql.exec(statement);
  const one = (where, ...binds) => rowsOf(sql.exec(`SELECT ${COLUMNS} FROM ws_mail_joins WHERE ${where}`, ...binds))[0] ?? null;
  return {
    byId: (mailboxId) => one("mailbox_id = ?", mailboxId),
    onNote: (note, name) => one("note = ? AND name = ?", note, name),
    named: (name) => rowsOf(sql.exec(`SELECT ${COLUMNS} FROM ws_mail_joins WHERE name = ? LIMIT ?`, name, MAX_HANDED_OVER)),
    ofGrant: (note, grantId) => rowsOf(sql.exec(`SELECT ${COLUMNS} FROM ws_mail_joins WHERE note = ? AND grant_id = ? ORDER BY name`, note, grantId)),
    add: ({ mailboxId, note, path, name, grantId, userId, member, readThrough }) =>
      sql.exec(
        "INSERT INTO ws_mail_joins (mailbox_id, note, path, name, grant_id, user_id, member, read_through, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        mailboxId, note, path, name, grantId, userId, member ? 1 : 0, readThrough, now(),
      ),
    remove: (mailboxId) => sql.exec("DELETE FROM ws_mail_joins WHERE mailbox_id = ?", mailboxId),
    give: (mailboxId, { grantId, userId, member }) => sql.exec("UPDATE ws_mail_joins SET grant_id = ?, user_id = ?, member = ? WHERE mailbox_id = ?", grantId, userId, member ? 1 : 0, mailboxId),
    mark: (mailboxId, readThrough) => sql.exec("UPDATE ws_mail_joins SET read_through = ? WHERE mailbox_id = ?", readThrough, mailboxId),
  };
}

/**
 * Of `rows`, the mailbox ids whose connection is gone: its person's own object says it ended, or it was a member's here
 * and that person has left. Anything nobody can answer for is kept, as a bot's login is (`botLogins.js`).
 */
async function deadAmong(store, rows) {
  const dead = new Set();
  const asked = [];
  for (const row of rows) {
    const left = row.member === 1 && store.members?.home?.() === ACCESS_HOMES.OBJECT && store.members.member(row.user_id) === null;
    if (left) dead.add(row.mailbox_id);
    else asked.push(row);
  }
  if (asked.length === 0 || !store.botLogins) return dead;
  const { said, gone } = await store.botLogins.ask([...new Set(asked.map((row) => row.grant_id))]);
  // A guest's own object is not among the members', so nobody holding theirs says nothing.
  for (const row of asked) if ((row.member === 1 ? gone : said)(row.grant_id)) dead.add(row.mailbox_id);
  return dead;
}

/** Where a join's note is now, if this reader may see it there; else where it was joined, which its holder knows. */
function pathOf(store, judge, join) {
  const row = rowsOf(store.sql.exec("SELECT id, kind, path, storage_key FROM ws_rows WHERE id = ? AND gone = 0 LIMIT 1", join.note))[0];
  const seen = row !== undefined && judge.sees({ id: row.id, kind: row.kind, path: row.path, storageKey: row.storage_key ?? null });
  return seen ? row.path : join.path;
}

/**
 * Answer one join op. `note` is the live row at `fields.path` this reader may see, or null (`mailOps.js`
 * `visibleNote`); `Refused` is the error a malformed ask throws.
 */
export async function serveMailJoins(store, op, fields, { judge, note, Refused }) {
  if (!isGrant(fields.grantId)) throw new Refused("a mail join names its connection");
  const joins = (store.mailJoins ??= mailJoins(store.sql));
  const { grantId } = fields;
  const userId = typeof fields.userId === "string" && fields.userId !== "" ? fields.userId : null;
  const holder = { grantId, userId, member: store.members?.member?.(userId) != null };
  const view = (row, path) => ({ mailboxId: row.mailbox_id, path, name: row.name, readThrough: row.read_through ?? null });

  if (op === MAIL_JOIN_OPS.BOX) {
    if (typeof fields.mailboxId !== "string" || (fields.readThrough !== undefined && !isTime(fields.readThrough))) throw new Refused("a mailbox is asked for by its id");
    const row = joins.byId(fields.mailboxId);
    if (row === null || row.grant_id !== grantId) return { served: true, mailbox: null };
    if (fields.readThrough !== undefined && !(Date.parse(row.read_through) >= Date.parse(fields.readThrough))) {
      joins.mark(row.mailbox_id, fields.readThrough);
      row.read_through = fields.readThrough;
    }
    return { served: true, mailbox: view(row, pathOf(store, judge, row)) };
  }

  if (op === MAIL_JOIN_OPS.HANDOVER) {
    if (!isName(fields.name) || !Array.isArray(fields.fromGrants)) throw new Refused("a hand-over names its bot");
    // Only a login the workspace has bound as that bot (`mailBots.js`), which the gateway lets an owner or editor do.
    if (!store.mailBots?.of(grantId).some((each) => each.bot === fields.name)) return { served: true, moved: 0 };
    const earlier = new Set(fields.fromGrants.slice(0, MAX_EARLIER));
    const others = joins.named(fields.name).filter((row) => row.grant_id !== grantId);
    const dead = await deadAmong(store, others);
    let moved = 0;
    for (const { mailbox_id: id } of others) {
      // Read again: the ask above let other calls in.
      const row = joins.byId(id);
      if (row === null || row.grant_id === grantId) continue;
      // The same person's other live connection is that bot's other login: its joins stay its own.
      if (!dead.has(id) && (!earlier.has(row.grant_id) || row.user_id === null || row.user_id === userId)) continue;
      joins.give(id, holder);
      moved += 1;
    }
    return { served: true, moved };
  }

  if (fields.name !== undefined && !isName(fields.name)) throw new Refused("a mail join names a mail name");
  if (note === null) return { served: true, found: false };
  if (op === MAIL_JOIN_OPS.UNJOIN) {
    const mine = joins.ofGrant(note.id, grantId).filter((row) => fields.name === undefined || row.name === fields.name);
    for (const row of mine) joins.remove(row.mailbox_id);
    return { served: true, found: true, left: mine.map((row) => row.name) };
  }

  if (fields.name === undefined) throw new Refused("a mail join names a mail name");
  const { claim } = fields;
  if (claim !== undefined && (!MAILBOX.test(claim?.mailboxId) || !(claim.readThrough === null || isTime(claim.readThrough)))) throw new Refused("a join brings its mailbox");
  let held = joins.onNote(note.id, fields.name);
  if (held !== null && held.grant_id !== grantId && (await deadAmong(store, [held])).has(held.mailbox_id)) {
    // Only the row that was judged: it may have been taken over while its person's object was asked.
    const now = joins.byId(held.mailbox_id);
    if (now !== null && now.grant_id === held.grant_id) joins.remove(held.mailbox_id);
    held = joins.onNote(note.id, fields.name);
  }
  if (held !== null) return { served: true, found: true, ...(held.grant_id === grantId ? { mailbox: view(held, note.path) } : { taken: true }) };
  if (claim === undefined) return { served: true, found: true, free: true };
  // An id already kept here is another join's: it is never answered for, and never made this one's.
  if (joins.byId(claim.mailboxId) !== null) throw new Refused("that mailbox is already joined");
  joins.add({ mailboxId: claim.mailboxId, note: note.id, path: note.path, name: fields.name, ...holder, readThrough: claim.readThrough });
  return { served: true, found: true, mailbox: view(joins.byId(claim.mailboxId), note.path) };
}
