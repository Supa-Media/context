/**
 * A BENCH WORLD'S CONTROL PLANE: what a world answers where a real deployment asks Convex.
 *
 * A world has no control plane (its environment's URL does not resolve). The few calls a replay's turn makes of one are
 * answered here instead, at the transport (`controlPlane/client.js` reads `WORLD_CONTROL_PLANE` from the environment
 * before it sends anything), so every caller of the control plane, `/mcp`'s store and Tex's MCP door alike, gets the
 * world's answer without knowing it is in one. Every other call is refused, exactly as an unreachable control plane is.
 *
 * - `/gateway/builtin-model`: a world person may always spend the built-in model, with no daily cap. Tex's rounds run
 *   on Tex's own keys; this is the verdict its `openProvider` asks before the first one.
 * - `/gateway/builtin-model/usage`: recorded, and nothing kept. A world's spend is nobody's bill.
 * - `/gateway/privacy` `resolveHandles`: `@name` is the world's person of that name (their user id), or nobody. A
 *   handle never leaves the world: only a person object of the same world is asked.
 * - `/gateway/email/*` and `/gateway/calendar/*`: the person's Gmail and calendar stand-in (`google.js`), kept in the
 *   person object the call's own workspace names; a person the plan gave none answers as one with nothing connected.
 *
 * Only `worldEnvOf` sets the key, only for the world's own door (`route.js`), and every answer first checks the
 * workspace the call names is a world's. A request cannot set an environment key.
 */

import { workspaceClient } from "../workspaceStore/api.js";
import { WORLD_CONTROL_PLANE } from "../controlPlane/client.js";
import { benchCall } from "../searchBench/setup.js";
import { WORLD_BUCKETS } from "../store/factory.js";
import { workspaceStub } from "../workspaceStore/api.js";
import { texBucket } from "../texStore/wire.js";
import { calendarDays, changeCalendar, GoogleRefused, mailFrom, outboxEntry, readMail, searchMail } from "./google.js";

export { WORLD_CONTROL_PLANE };
/** Rounds left, as the control plane counts them: a number, never a cap a world reaches. */
export const WORLD_REMAINING = 1000;
const WORLD_ID = /^(wx_[0-9a-f]{16}_)[a-z0-9_]{1,40}$/;
const HANDLE = /^@?([a-z0-9][a-z0-9-]{0,39})$/;
const MAX_HANDLES = 50;

/** The world prefix of a world workspace's id, or null. */
const prefixOf = (workspaceId) => (typeof workspaceId === "string" ? WORLD_ID.exec(workspaceId)?.[1] ?? null : null);

/** `@name` to the world person of that name, asked of their own person object in the bench namespace only. */
async function resolveHandle(bench, prefix, handle) {
  const name = typeof handle === "string" ? HANDLE.exec(handle.toLowerCase())?.[1] : null;
  if (!name) return { handle, grantee: null };
  const personalWorkspaceId = `${prefix}${name.replace(/-/g, "_")}`;
  const state = await workspaceClient(bench, personalWorkspaceId).access.state().catch(() => null);
  const userId = `user_${personalWorkspaceId}`;
  return { handle, grantee: state?.person === userId ? { kind: "user", id: userId } : null };
}

/**
 * The world's answer for one control-plane call (`path`, `body`), as the parsed JSON a real one sends, or null for a
 * call a world does not answer (the transport refuses it).
 */
export function worldControlPlane(bench) {
  return async (path, body) => {
    const prefix = prefixOf(body?.expectedWorkspaceId);
    if (prefix === null) return null;
    if (path === "/gateway/builtin-model") return { verdict: { allowed: true, remaining: WORLD_REMAINING } };
    if (path === "/gateway/builtin-model/usage") return { recorded: true };
    if (path === "/gateway/privacy" && body.op === "resolveHandles" && Array.isArray(body.handles) && body.handles.length <= MAX_HANDLES) {
      return { ok: true, resolved: await Promise.all(body.handles.map((h) => resolveHandle(bench, prefix, typeof h === "string" ? h : h?.handle))) };
    }
    if (MAIL_ROUTES.has(path)) return await google(bench, body.expectedWorkspaceId, path, body);
    return null;
  };
}

const MAIL_ROUTES = new Set(["/gateway/email/search", "/gateway/email/read", "/gateway/email/send", "/gateway/email/draft", "/gateway/calendar/days", "/gateway/calendar/event"]);
const NOTHING_CONNECTED = { "/gateway/email/search": "no_mailbox", "/gateway/email/read": "no_mailbox", "/gateway/email/send": "no_sender", "/gateway/email/draft": "no_sender", "/gateway/calendar/days": "no_calendar", "/gateway/calendar/event": "no_calendar" };

/** One mail or calendar call, answered from the stand-in in the person object of the call's own workspace. */
async function google(bench, workspaceId, path, body) {
  const { google: held } = await benchCall(bench, workspaceId, "/bench/google", { op: "get" });
  if (!held) return { ok: false, refused: NOTHING_CONNECTED[path], mailboxes: [] };
  const record = async () => (await benchCall(bench, workspaceId, "/bench/google", { op: "record", entry: outboxEntry(path, body, Date.now()) })).ok === true;
  try {
    if (path === "/gateway/email/search") return searchMail(held, body);
    if (path === "/gateway/email/read") return readMail(held, body);
    if (path === "/gateway/calendar/days") return await calendarDays(held, body, held.timeZone);
    if (path === "/gateway/calendar/event") {
      const { answer, events } = changeCalendar(held, body);
      if (answer.ok !== true || body.check === true) return answer;
      if (!(await record())) return { ok: false, refused: "daily_limit" };
      if (events !== null) await benchCall(bench, workspaceId, "/bench/google", { op: "events", events });
      return answer;
    }
    const from = mailFrom(held, body.email);
    if (from.ok !== true || body.check === true) return from;
    if (!(await record())) return { ok: false, refused: "daily_limit" };
    return from;
  } catch (error) {
    if (error instanceof GoogleRefused || error instanceof TypeError) return { ok: false, refused: "invalid" };
    throw error;
  }
}

/**
 * A world workspace's bucket: its keys outside the notes (`.context/approvals/`, files) kept in its own bench object,
 * beside its notes, since a world's binding names a bucket that does not exist. Null for any id not a world's.
 */
export const worldBucket = (bench) => (workspaceId) => (prefixOf(workspaceId) === null ? null : texBucket(workspaceStub(bench, workspaceId)));

const made = new WeakMap();
/** The bench environment with the world's control plane and buckets: what the world's door runs a world grant's call in. */
export function worldEnvOf(bench) {
  if (!made.has(bench)) made.set(bench, { ...bench, [WORLD_CONTROL_PLANE]: worldControlPlane(bench), [WORLD_BUCKETS]: worldBucket(bench) });
  return made.get(bench);
}
