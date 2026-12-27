/**
 * What the red-main mail remembers (`redMain/door.js`, docs/decisions/testing/red-main-mail.md): one small object,
 * `red-main`, beside the token and share indexes, and like them never a workspace. It keeps
 *
 * - **home**: the usage workspace's id and the owner who keeps its usage source, written by each hourly usage run once
 *   that run has checked both (`data/sync/runUsage.js`). The door has no session, so this is how it knows where bots
 *   have their mail. A source nobody runs any more leaves a home the door checks again (still an owner) on every call.
 * - **tokens**: the id of each GitHub token used, until it would have expired, so none is taken twice.
 * - **sent**: each run and kind of notice that was sent, so each is sent once. A claim that was never finished (the
 *   gateway died in between) can be taken again after `CLAIM_MS`.
 *
 * No words, names or addresses are kept here.
 */

import { objectByName } from "../objectPlace.js";
import { callTexStore } from "../texStore/wire.js";

export const RED_MAIN_OBJECT = "red-main";
const OPS = Object.freeze({ ARM: "redmain.arm", HOME: "redmain.home", SPEND: "redmain.spend", CLAIM: "redmain.claim", DONE: "redmain.done", RELEASE: "redmain.release" });
const KNOWN = new Set(Object.values(OPS));
/** How long a claim nobody finished holds a notice back. */
export const CLAIM_MS = 2 * 60_000;
const WORKSPACE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const USER_ID = /^[A-Za-z0-9_|:.-]{1,128}$/;
const TOKEN_ID = /^[\x21-\x7e]{1,200}$/;
const RUN = /^[1-9]\d{0,19}$/;
const KIND = /^[a-z-]{1,32}$/;

export const isRedMainCall = (op) => KNOWN.has(op);

/** The gateway's client. `null` without the binding. */
export function redMainIndex(env) {
  const namespace = env?.WORKSPACE_STORE;
  if (!namespace || typeof namespace.idFromName !== "function") return null;
  const stub = objectByName(namespace, RED_MAIN_OBJECT);
  const ask = async (op, fields = {}) => await (await callTexStore(stub, op, {}, new TextEncoder().encode(JSON.stringify(fields)))).json();
  return {
    arm: async ({ workspaceId, userId }) => await ask(OPS.ARM, { workspaceId, userId }),
    /** `{workspaceId, userId}` or null before the first usage run. */
    home: async () => (await ask(OPS.HOME)).home ?? null,
    /** True the first time this token is used, false ever after. */
    spend: async ({ token, until, now }) => (await ask(OPS.SPEND, { token, until, now })).fresh === true,
    /** `yours` to send, `sent` already, or `held` by a try that hasn't finished. */
    claim: async ({ run, kind, now }) => (await ask(OPS.CLAIM, { run, kind, now })).claim,
    done: async ({ run, kind }) => await ask(OPS.DONE, { run, kind }),
    release: async ({ run, kind }) => await ask(OPS.RELEASE, { run, kind }),
  };
}

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** The object's side, over `sql`. Each call is one synchronous step, so two at once can't both win. */
export function serveRedMainIndex(sql, op, fields) {
  sql.exec("CREATE TABLE IF NOT EXISTS red_main_home (id INTEGER PRIMARY KEY CHECK (id = 1), workspace TEXT NOT NULL, user TEXT NOT NULL)");
  sql.exec("CREATE TABLE IF NOT EXISTS red_main_tokens (token TEXT PRIMARY KEY, until INTEGER NOT NULL)");
  sql.exec("CREATE INDEX IF NOT EXISTS red_main_tokens_until ON red_main_tokens (until)");
  sql.exec("CREATE TABLE IF NOT EXISTS red_main_sent (run TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (run, kind))");
  const refused = (message) => Response.json({ error: "refused", message }, { status: 422 });
  if (op === OPS.ARM) {
    if (!WORKSPACE_ID.test(fields.workspaceId ?? "") || !USER_ID.test(fields.userId ?? "")) return refused("a home is a workspace and its owner");
    sql.exec("INSERT OR REPLACE INTO red_main_home (id, workspace, user) VALUES (1, ?, ?)", fields.workspaceId, fields.userId);
    return Response.json({ ok: true });
  }
  if (op === OPS.HOME) {
    const row = all(sql.exec("SELECT workspace, user FROM red_main_home WHERE id = 1"))[0];
    return Response.json({ home: row ? { workspaceId: row.workspace, userId: row.user } : null });
  }
  if (op === OPS.SPEND) {
    if (!TOKEN_ID.test(fields.token ?? "") || !Number.isSafeInteger(fields.until) || !Number.isSafeInteger(fields.now)) return refused("a token has an id and an end");
    sql.exec("DELETE FROM red_main_tokens WHERE until < ?", fields.now);
    if (all(sql.exec("SELECT token FROM red_main_tokens WHERE token = ?", fields.token)).length > 0) return Response.json({ fresh: false });
    sql.exec("INSERT INTO red_main_tokens (token, until) VALUES (?, ?)", fields.token, fields.until);
    return Response.json({ fresh: true });
  }
  if (!RUN.test(fields.run ?? "") || !KIND.test(fields.kind ?? "")) return refused("a notice is a run and a kind");
  if (op === OPS.CLAIM) {
    if (!Number.isSafeInteger(fields.now)) return refused("a claim has a time");
    const held = all(sql.exec("SELECT at, done FROM red_main_sent WHERE run = ? AND kind = ?", fields.run, fields.kind))[0];
    if (held && Number(held.done) === 1) return Response.json({ claim: "sent" });
    if (held && Number(held.at) > fields.now - CLAIM_MS) return Response.json({ claim: "held" });
    sql.exec("INSERT OR REPLACE INTO red_main_sent (run, kind, at, done) VALUES (?, ?, ?, 0)", fields.run, fields.kind, fields.now);
    return Response.json({ claim: "yours" });
  }
  if (op === OPS.DONE) sql.exec("UPDATE red_main_sent SET done = 1 WHERE run = ? AND kind = ?", fields.run, fields.kind);
  // Only an unfinished claim is given back: what was sent stays sent.
  else sql.exec("DELETE FROM red_main_sent WHERE run = ? AND kind = ? AND done = 0", fields.run, fields.kind);
  return Response.json({ ok: true });
}
