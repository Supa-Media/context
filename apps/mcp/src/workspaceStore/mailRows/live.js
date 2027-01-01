/**
 * The Agent Mail page's live socket, kept by the workspace object (SUPA-292; frames in
 * `packages/shared/src/mailFrames.cjs`). Built as the live file tree is (`../treeSockets.js`): the gateway's route
 * (`live/mailSocketRoute.js`) has already checked who is asking and names the reader in one header, sockets hibernate,
 * and everything a socket needs after the object wakes is in this object's SQLite.
 *
 * ## A frame is a hint, never mail
 *
 * It names a chat, a thread and a time. The page then asks for that thread through a read, which checks access again.
 *
 * ## Who hears of a change is decided when it is sent
 *
 * A socket keeps who its reader is, never what they may see. Each pass judges that reader again as a read is
 * (`../serve.js` `judgeFor`), so someone whose access to a note was taken away a moment ago hears nothing more about
 * it, and someone removed from the workspace has their socket closed. A `seen` change goes only to the person who read
 * it: nobody else is told.
 *
 * ## One frame says something itself
 *
 * How a bot is doing (`botChanged`): the sign a read would give this same reader (`../botStates.js`), made for each when
 * it is sent and left out where it is what they were last told.
 *
 * Where mail is not served live (the switch is off, `store.mailRows` is null, or the notes are not in this object) a socket
 * is answered `not_served` and closed, and the page goes back to asking every 2 minutes.
 */

import {
  decodeMailClientFrame,
  MAIL_CLOSE_NOT_SERVED,
  MAIL_CLOSE_REAUTH,
  MAIL_SOCKET_MAX_MS,
  mailAsksFrame,
  mailBotFrame,
  mailChangeFrame,
  mailNotServedFrame,
  mailPinsFrame,
  mailPongFrame,
} from "../../../../../packages/shared/src/mailFrames.cjs";
import { HOMES } from "../api.js";
import { judgeFor } from "../serve.js";
import { readerOf } from "../treeSockets.js";
import { askCounts } from "./reads.js";
import { cardsOf, handlesKept, sameChats, seatsOf } from "./sameChat.js";

/** The object path a mail socket connects to, beside the tree's. */
export const MAIL_SOCKET_PATH = "/mail";
export const MAIL_READER_HEADER = "x-mail-reader";
/** Saves are gathered this long before readers are told, so a burst is one pass. */
export const MAIL_GATHER_MS = 25;
/** Asks are counted on a slower gather than changes are told: a count reads every open ask. */
export const ASKS_GATHER_MS = 1_000;
/**
 * And this long after the last count, however much changes. Each open page is counted for on its own, in front or not,
 * and one count a second took 7 to 8% of a busy workspace's computing (production, 2026-12-24, two profiles).
 */
export const ASKS_REST_MS = 10_000;

const SCHEMA = `CREATE TABLE IF NOT EXISTS ws_mail_sockets (id TEXT PRIMARY KEY, reader TEXT NOT NULL, watching INTEGER NOT NULL DEFAULT 0, asks TEXT NOT NULL DEFAULT '')`;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** The reader the gateway named (`readerOf`), with the names and the grant their asks are counted by, or null. */
function mailReaderOf(raw) {
  const reader = readerOf(raw);
  if (reader === null) return null;
  const { handles, grantId } = JSON.parse(raw);
  return {
    ...reader,
    handles: Array.isArray(handles) ? handles.filter((handle) => typeof handle === "string" && /^@[a-z0-9][a-z0-9._-]{0,63}$/.test(handle)).slice(0, 20) : [],
    grantId: typeof grantId === "string" && grantId.length <= 128 ? grantId : null,
  };
}

/**
 * @param {{acceptWebSocket: Function, getWebSockets: Function}} state  the Durable Object's state
 * @param {{exec: Function}} sql
 * @param {{rows: object, members?: object, mailRows: object|null}} store  the object's store
 * @param {{now?: () => number, pair?: () => [WebSocket, WebSocket], schedule?: (fn: () => void, ms: number) => unknown, upgraded?: (client: WebSocket) => Response, counts?: typeof askCounts}} [deps]
 *   `pair` and `upgraded` are the runtime's (`WebSocketPair`, a 101) unless a test passes its own; `counts` is the asks'.
 */
export function mailSockets(state, sql, store, deps = {}) {
  const counts = deps.counts ?? askCounts;
  const now = deps.now ?? (() => Date.now());
  const schedule = deps.schedule ?? ((fn, ms) => setTimeout(fn, ms));
  const pair = deps.pair ?? (() => {
    const made = new WebSocketPair();
    return [made[0], made[1]];
  });
  const upgraded = deps.upgraded ?? ((client) => new Response(null, { status: 101, webSocket: client }));
  /** Changes waiting to be told, the newest of each kind per thread (and per person, for `seen`). */
  let pending = new Map();
  let asksPending = false;
  /** When asks were last counted for every page. */
  let asksCounted = Number.NEGATIVE_INFINITY;
  /** Who pinned or unpinned a chat since the last pass. */
  let pinned = new Set();
  /** Bots that changed, by mail name, and cards that were saved, by path; and what each socket was last told of a bot. */
  let bots = { names: new Set(), paths: new Set() };
  const told = new WeakMap();

  const served = () => (store.mailRows ?? null) !== null && store.rows.home() === HOMES.OBJECT;
  /** The reader judged now, or null for someone who is not a member here (or where no rules are held to judge by). */
  const judgeNow = (reader) => {
    const judge = judgeFor(store.rows, { scope: reader.scope, groups: reader.groups, audience: "member", userId: reader.userId ?? null, asPerson: reader.asPerson === true }, store.members ?? null);
    return judge.clearance === null ? null : judge;
  };

  const socketId = (ws) => {
    try {
      const held = ws.deserializeAttachment();
      return held && held.mail === true && typeof held.id === "string" ? held.id : null;
    } catch {
      return null;
    }
  };
  const forget = (id) => sql.exec("DELETE FROM ws_mail_sockets WHERE id = ?", id);
  const close = (ws, code, reason) => {
    try {
      ws.close(code, reason);
    } catch {
      // Already closing.
    }
  };
  const send = (ws, frame) => {
    try {
      ws.send(frame);
    } catch {
      // A socket that closed under this pass never keeps the others from hearing.
    }
  };
  const openSockets = () => state.getWebSockets("mail").filter((ws) => ws.readyState === undefined || ws.readyState === 1);
  const leave = (ws, id, code, reason) => {
    forget(id);
    if (code === MAIL_CLOSE_NOT_SERVED) send(ws, mailNotServedFrame());
    close(ws, code, reason);
  };

  /**
   * The socket as it stands now: `{id, reader, judge, watching, asks}`, or null once it has been closed because mail is
   * not served here, its grant needs checking again, or its reader is no longer a member.
   */
  const standing = (ws) => {
    const id = socketId(ws);
    if (id === null) return null;
    const row = all(sql.exec("SELECT reader, watching, asks FROM ws_mail_sockets WHERE id = ?", id))[0];
    if (row !== undefined && !served()) return leave(ws, id, MAIL_CLOSE_NOT_SERVED, "not served"), null;
    const reader = row === undefined ? null : JSON.parse(row.reader);
    const judge = reader === null || reader.deadline <= now() ? null : judgeNow(reader);
    if (judge === null) return leave(ws, id, MAIL_CLOSE_REAUTH, "reauthorize"), null;
    return { id, reader, judge, watching: Number(row.watching) === 1, asks: row.asks };
  };

  const sendAsks = (ws, socket) => {
    const frame = mailAsksFrame(counts(store, socket.judge, { userId: socket.reader.userId ?? null, grantId: socket.reader.grantId, handles: socket.reader.handles }));
    if (frame === null || frame === socket.asks) return;
    sql.exec("UPDATE ws_mail_sockets SET asks = ? WHERE id = ?", frame, socket.id);
    send(ws, frame);
  };

  const flush = () => {
    const changes = [...pending.values()];
    const theirs = pinned;
    pending = new Map();
    pinned = new Set();
    if (changes.length === 0 && theirs.size === 0) return;
    for (const ws of openSockets()) {
      const socket = standing(ws);
      if (socket === null || !socket.watching) continue;
      if (theirs.has(socket.reader.userId)) send(ws, mailPinsFrame());
      if (changes.length === 0) continue;
      const notes = store.mailRows.visible(socket.judge);
      const own = (socket.reader.handles ?? []).map((handle) => ({ handle, account: socket.reader.userId }));
      // Named as this reader's own reads name it, or the page would not know the chat it has open.
      const chats = sameChats(store, { person: socket.reader.userId ?? null, people: [...handlesKept(sql), ...own] });
      for (const change of changes) {
        if (change.person !== null && change.person !== socket.reader.userId) continue;
        if (notes.sees(change.noteId)) send(ws, mailChangeFrame({ ...change.said, chat: chats.of(change.noteId, change.said.chat) }));
      }
    }
  };

  const flushBots = () => {
    const { names, paths } = bots;
    bots = { names: new Set(), paths: new Set() };
    const open = openSockets();
    if (open.length === 0 || (names.size === 0 && paths.size === 0)) return;
    // A card saved a moment ago is not the one remembered.
    if (paths.size > 0) store.areaRoutines?.bots?.forget?.();
    const changed = [...cardsOf(store).byMail].filter(([name, card]) => names.has(name) || paths.has(card.path));
    if (changed.length === 0) return;
    const [seats, people] = [seatsOf(sql), handlesKept(sql)];
    for (const ws of open) {
      const socket = standing(ws);
      if (socket === null || !socket.watching) continue;
      const handles = [...(socket.reader.handles ?? []), ...people.filter((each) => each.account === socket.reader.userId).map((each) => each.handle)];
      if (!told.has(ws)) told.set(ws, new Map());
      for (const [name, card] of changed) {
        const sign = store.botStates.signOf(card, { judge: socket.judge, handles });
        // Named every way a chat's side can be: the bot itself, and each position it holds.
        const frame = sign === null ? null : mailBotFrame({ ids: [name, ...seats.filter((seat) => seat.actor === name).map((seat) => seat.id)], bot: sign });
        if (frame === null || told.get(ws).get(name) === frame) continue;
        told.get(ws).set(name, frame);
        send(ws, frame);
      }
    }
  };

  const flushAsks = () => {
    asksPending = false;
    asksCounted = now();
    for (const ws of openSockets()) {
      const socket = standing(ws);
      if (socket !== null && socket.watching) sendAsks(ws, socket);
    }
  };

  const countAsksSoon = () => {
    if (asksPending || openSockets().length === 0) return;
    asksPending = true;
    schedule(flushAsks, Math.max(ASKS_GATHER_MS, Math.min(ASKS_REST_MS, asksCounted + ASKS_REST_MS - now())));
  };

  return {
    /** Open a socket for the reader the gateway named. */
    accept(request) {
      const reader = mailReaderOf(request.headers.get(MAIL_READER_HEADER));
      if (reader === null) return new Response(JSON.stringify({ error: "bad_reader" }), { status: 400 });
      const [client, server] = pair();
      state.acceptWebSocket(server, ["mail"]);
      // A change is on its way (`marks.js`): these rows may be older than it. Refused, and the app asks again.
      if (!served() || store.marks?.behind() === true) {
        send(server, mailNotServedFrame());
        close(server, MAIL_CLOSE_NOT_SERVED, "not served");
        return upgraded(client);
      }
      sql.exec(SCHEMA);
      // A socket that went without a close event left its row: drop every one no open socket holds.
      const live = new Set(openSockets().map(socketId).filter((held) => held !== null));
      // full-scan-ok: one row per open socket of one workspace, and each is wanted.
      for (const { id: held } of all(sql.exec("SELECT id FROM ws_mail_sockets"))) if (!live.has(held)) forget(held);
      const id = crypto.randomUUID();
      const deadline = Math.min(reader.deadline, now() + MAIL_SOCKET_MAX_MS);
      sql.exec("INSERT INTO ws_mail_sockets (id, reader) VALUES (?, ?)", id, JSON.stringify({ ...reader, deadline }));
      server.serializeAttachment({ mail: true, id });
      return upgraded(client);
    },

    /** Whether `ws` is one of these, so the object hands its frames here. */
    owns: (ws) => socketId(ws) !== null,

    message(ws, raw) {
      const socket = standing(ws);
      if (socket === null) return;
      const frame = decodeMailClientFrame(raw);
      if (frame === null) return leave(ws, socket.id, 1008, "bad frame");
      if (frame.t === "ping") return send(ws, mailPongFrame());
      sql.exec("UPDATE ws_mail_sockets SET watching = 1 WHERE id = ?", socket.id);
      sendAsks(ws, socket);
    },

    closed(ws) {
      const id = socketId(ws);
      if (id !== null) forget(id);
    },

    /**
     * Mail in one note changed (`seams.js` `changed`). `threads` are the thread ids, `at` when (milliseconds), `what`
     * "message", "state", "seen" or "read". `person` is the account whose read mark moved, and a `seen` change without one is
     * told to nobody. "pins" has only the `person` whose pinned chats changed.
     */
    changed({ note_id: noteId, chat, threads, at, what, person = null } = {}) {
      if (what === "asks") return countAsksSoon();
      if (what === "pins") {
        if (typeof person !== "string" || person === "") return;
        if (pending.size === 0 && pinned.size === 0) schedule(flush, MAIL_GATHER_MS);
        return void pinned.add(person);
      }
      if (typeof noteId !== "string" || noteId === "") return;
      if (what === "seen" ? typeof person !== "string" || person === "" : person !== null) return;
      for (const thread of Array.isArray(threads) ? threads : []) {
        const said = { chat, thread, at, what };
        if (mailChangeFrame(said) === null) continue;
        if (pending.size === 0 && pinned.size === 0) schedule(flush, MAIL_GATHER_MS);
        pending.set(JSON.stringify([noteId, thread, what, person]), { noteId, person, said });
      }
      if (what !== "seen" && what !== "read") countAsksSoon();
    },

    /** How a bot is doing changed (`{bot}`, its mail name), or a note that may be its card was saved (`{path}`). */
    botChanged({ bot = null, path = null } = {}) {
      if (bots.names.size === 0 && bots.paths.size === 0) schedule(flushBots, MAIL_GATHER_MS);
      if (bot !== null) bots.names.add(bot);
      if (path !== null) bots.paths.add(path);
    },

    /** Rules, members, rows or the switch changed: every socket is judged again now, and its asks counted again. */
    recheck() {
      for (const ws of openSockets()) standing(ws);
      countAsksSoon();
    },

    /** For tests: run a gathered pass now. */
    flush,
    flushBots,
    flushAsks,
  };
}
