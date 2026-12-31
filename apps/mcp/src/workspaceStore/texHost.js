/**
 * A person's Tex, kept in their personal workspace's object (decided by the
 * owner, 2026-11-02: "@seyi is my personal workspace, the tex has a folder in
 * there, and this all lives in 1 durable object";
 * `docs/decisions/texting-assistant/tex-durable-objects.md`).
 *
 * The same Tex store a group chat has (`texStore/engine.js`): notes and
 * records, the chat's ledger, the Tex page's sockets and the routine alarms,
 * over the workspace object's own SQLite. Tex's notes sit in their own tables
 * (`tex_objects`, `tex_chunks`), never among the workspace's notes, so no
 * workspace read, listing, fact or backfill sees them; they are reached only
 * through their rows' Tex keys (`store/texRouting.js`), as before.
 *
 * - **Who calls.** Only a call naming its owner (`x-tex-owner`), which only the
 *   gateway's stub sets (`texStore/wire.js` `texStoreStub`), and only the one
 *   person whose workspace this is: the first owner seen is kept, and the
 *   object's own name is checked when the runtime gives it.
 * - **First call.** Copies the person's Tex store in and checks it
 *   (`texStore/merge.js` `mergeIn`) before anything is answered. A failed copy
 *   answers 503 and keeps nothing; the next call starts it again.
 * - **The alarm.** One runtime alarm for the object: the earliest of a routine,
 *   an open page's poll, and the workspace's own retry of an owed member write.
 * - **Moving out** (Dev2, 2026-12-31: "move everything"). The Tex object that runs the person's chat takes the store as a
 *   group's is taken (`texStore/handOut.js`). From then on every call is passed on there, and this object keeps a list of
 *   the notes for search (`texAway.js`) and its old copy, which nothing reads, until Dev2 says or the person's Tex is wiped.
 */

import { TexEngine } from "../texStore/engine.js";
import { TEX_TABLES } from "../texStore/objects.js";
import { routineDispatchFor } from "../texStore/dispatch.js";
import { MERGE_OPS, logMerge, mergeIn, mergedName, personWorkspaceOf, purgeMerged } from "../texStore/merge.js";
import { MOVE_OPS, OWNER_HEADER, TexMoved } from "../texStore/move.js";
import { HAND_HEADER, HAND_OPS, PERSON_OWNER, forwardHanded, handHolds, handed, handing, logHand, serveHandOut } from "../texStore/handOut.js";
import { clearAlarms } from "../texStore/alarms.js";
import { forgetPersonInTex, wipeBotStores } from "./botStores.js";
import { forgetAway, leave, texAway } from "./texAway.js";
import { wipeThreads } from "./threadRetention.js";

const CALL = "x-tex-call";
const SCHEMA = "CREATE TABLE IF NOT EXISTS tex_place (k TEXT PRIMARY KEY, v TEXT NOT NULL)";
const rows = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** Whether a call to a workspace object is for its person's Tex: it names an owner. */
export function isTexCall(request) {
  return request.headers.has(OWNER_HEADER);
}

function placeOf(sql) {
  sql.exec(SCHEMA);
  const out = {};
  for (const row of rows(sql.exec("SELECT k, v FROM tex_place"))) out[row.k] = JSON.parse(row.v);
  return out;
}

function setPlace(sql, fields) {
  sql.exec(SCHEMA);
  for (const [k, v] of Object.entries(fields)) sql.exec("INSERT INTO tex_place (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", k, JSON.stringify(v));
}

function callOf(request) {
  try {
    return JSON.parse(decodeURIComponent(request.headers.get(CALL) ?? "null")) ?? {};
  } catch {
    return {};
  }
}

/** The copy kept here after a hand-over, with the person's Tex wiped where it lives. */
function clearKept(sql) {
  for (const table of [TEX_TABLES.chunks, TEX_TABLES.objects, "ledger", "ledger_chats", "ledger_rounds", "ledger_warm", "ledger_frozen"]) sql.exec(`DELETE FROM ${table}`);
  clearAlarms(sql);
  forgetAway(sql);
}

/** Whether this object's person's Tex has been copied in: only then does its alarm run routines. */
export function texArrived(sql) {
  return placeOf(sql).arrivedAt !== undefined;
}

/**
 * @param {object} state the workspace object's state
 * @param {object} env the Worker's bindings
 * @param {{otherWake?: () => (number|null), dispatch?: Function, now?: () => number, pageDeps?: object, sql?: {exec: Function}}} [options]
 *   `sql` is the workspace object's counted handle: Tex's reads are in its `cost` points like any other
 *   (2026-12-25: they were not, and a page reading tens of thousands of rows a call was counted as reading none).
 */
export function texHost(state, env, { otherWake = () => null, dispatch = routineDispatchFor(env), now = Date.now, pageDeps = {}, sql = state.storage.sql, onTablesReady = () => {} } = {}) {
  /** Handed over, or being handed over: nothing is written here. */
  const guard = () => {
    const place = placeOf(sql);
    if (handed(place) || handing(place, now())) throw new TexMoved();
  };
  const engine = new TexEngine(state, env, { dispatch, now, pageDeps, tables: TEX_TABLES, guard, otherWake, sql });
  const holds = handHolds(now);
  let running = false;
  const refuse = (error, status = 400) => Response.json({ error }, { status });

  /** The object's own workspace, when the runtime names it (`workspace:<id>`); null when it does not. */
  const ownName = () => {
    const name = state?.id?.name;
    return typeof name === "string" && name !== "" ? name : null;
  };

  const armOther = () => {
    const at = otherWake();
    if (typeof at === "number") state.storage.setAlarm(at);
  };
  /** One call to the person's Tex where it lives now, for search's read-back. */
  const askAway = async (call) => {
    const place = placeOf(sql);
    const request = new Request(`https://tex-store.internal/${call.op}`, { method: "POST", headers: { [CALL]: encodeURIComponent(JSON.stringify(call)), [OWNER_HEADER]: place.owner } });
    return await forwardHanded(env, place, request, new ArrayBuffer(0));
  };
  const away = texAway(sql, askAway);

  /** The Tex object that runs the person's chat, taking the store over. */
  const handOut = async (call, owner) => {
    // The older search indexes read the text beside them: a person's Tex leaves only where the search copy serves.
    if (env?.CONTEXT_SEARCH_SPLIT_SERVE !== "on") return refuse("search_not_split", 409);
    const answer = await serveHandOut(call, owner, {
      sql,
      objects: engine.objects,
      place: placeOf(sql),
      now,
      env,
      whose: PERSON_OWNER,
      busy: () => running,
      // The list for search is made in the same step that ends this store, so no write falls between the two.
      write: (fields) => state.storage.transactionSync(() => {
        if (fields.handedAt !== undefined) leave(sql);
        setPlace(sql, fields);
      }),
      retired: () => {
        onTablesReady();
        engine.wipePage();
        state.storage.deleteAlarm();
        armOther();
      },
    });
    if (call.op !== "hand_page" && call.op !== "hand_ledger") logHand(call.op, answer.status, placeOf(sql));
    if (!handing(placeOf(sql), now())) holds.settled();
    return answer;
  };

  return {
    engine,
    /** The text of a Tex note that lives in Tex's own object (`texAway.js`). */
    away,

    async fetch(request) {
      const owner = request.headers.get(OWNER_HEADER) ?? "";
      const call = callOf(request);
      const op = call.op ?? null;
      if (personWorkspaceOf(owner) === null) return refuse("not_this_object");
      const named = ownName();
      if (named !== null && named !== mergedName(owner)) return refuse("not_this_object");
      const place = placeOf(sql);
      if (place.owner !== undefined && place.owner !== owner) return refuse("not_this_object");
      // The calls one Tex store makes to another are never answered here: this is where a person's Tex ends.
      if (MOVE_OPS.has(op) || MERGE_OPS.has(op)) return refuse("unknown_op");
      engine.ready();
      // Let WorkspaceStore attach triggers to tex_objects before mergeIn or the first write lands.
      onTablesReady();
      const body = await request.arrayBuffer();
      if (place.arrivedAt === undefined) {
        // A throw inside `blockConcurrencyWhile` resets the object, so a failed copy is caught in here and answered as one.
        const failed = await state.blockConcurrencyWhile(async () => {
          if (placeOf(sql).arrivedAt !== undefined) return false;
          try {
            const merged = await mergeIn({ sql, objects: engine.objects, env, owner, now });
            setPlace(sql, { owner, arrivedAt: now(), keys: merged.keys, bytes: merged.bytes, alarms: merged.alarms, entries: merged.entries });
            engine.arm();
            logMerge(env, "ok", merged);
            return false;
          } catch (error) {
            logMerge(env, "failed", { oldId: error?.oldId });
            return true;
          }
        });
        if (failed) return refuse("tex_store_moving", 503);
      }
      if (HAND_OPS.has(op)) return request.headers.get(HAND_HEADER) === "door" ? await handOut(call, owner) : refuse("unknown_op");
      const answer = await holds.through(
        () => engine.serve(request, body),
        () => placeOf(sql),
        () => away.write(call, body, () => forwardHanded(env, placeOf(sql), request, body)),
      );
      if (op === "wipe" && answer.ok) {
        wipeThreads(sql);
        if (handed(placeOf(sql))) clearKept(sql);
        else engine.wiped();
        // The person's old Tex store goes too, so nothing of their Tex is kept anywhere.
        await purgeMerged(env, owner);
        // A workspace's wipe is its deletion (`apps/convex/functions/texStoreWipe.ts`), so its bots' own stores go with
        // it. One that could not be emptied fails the call, which is then asked again; wiping twice does nothing.
        const workspaceId = personWorkspaceOf(owner);
        const left = await wipeBotStores(sql, env, workspaceId);
        // The person's own work list is Tex's to delete, asked again the same way. Bots never wait for it.
        const forgotten = await forgetPersonInTex(env, workspaceId).then(() => true, () => false);
        if (left > 0) return refuse("bot_stores_not_wiped", 503);
        if (!forgotten) return refuse("person_not_forgotten", 503);
      }
      return answer;
    },

    /** The alarm's Tex half: routines and an open page's poll, once the person's Tex is here. */
    async alarm() {
      if (!texArrived(sql)) return;
      const place = placeOf(sql);
      // Its routines run where it lives now. Being handed over: asked again once that is settled.
      if (handed(place)) return;
      if (handing(place, now())) return void state.storage.setAlarm(Math.min(place.handUntil, otherWake() ?? Infinity));
      running = true;
      try {
        await engine.runDue();
      } finally {
        running = false;
      }
    },

    /** Re-arm from every wake the object has; before the Tex is here, only the host's own. */
    arm() {
      const place = placeOf(sql);
      // Being handed over, its routines wait: armed for one that is due, the alarm would only fire again and again.
      if (handing(place, now())) return void state.storage.setAlarm(Math.min(place.handUntil, otherWake() ?? Infinity));
      if (place.arrivedAt !== undefined && !handed(place)) return engine.arm();
      armOther();
    },

    owns: (ws) => engine.owns(ws),
    message: (ws, raw) => engine.message(ws, raw),
  };
}
