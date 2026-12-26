/**
 * Which runs on a kept computer may have the environment's logins added to their requests, decided by the workspace
 * object (docs/decisions/app-and-console/computer-logins.md). The object holds everything the answer hangs on: the
 * computer's key and mark, the run, and the person's yes to the exact card and environment the run was started from.
 *
 * - `approve` keeps that yes: one version for each person and bot. The gateway takes it from the person in the app alone
 *   (`botRunner/loginApproval.js`), never from a bot or a connected app, which write notes as that same person.
 * - `use` answers one request: signed with this computer's key, for this address, now and never before, by a run that is
 *   live here and holds the grant it was started with. A refusal says `unknown_run` whatever was wrong, so nobody learns
 *   which part of a guess was right; only a bad signature, time or repeat says `unauthorized`.
 * - `live` asks the same of the run again while an answer streams. With `waitMs` it is held here and answers the moment
 *   the run may not have its logins any more, as `runWait.js` holds a job's read, so one call covers a while.
 *
 * No login is here, and none is ever sent here.
 */

import protocol from "../../../../packages/shared/src/machineProtocol.cjs";
import { keptForAll } from "./machineRoom.js";
import { dedicatedTo } from "./machines.js";
import { verifyEd25519 } from "./machineSockets.js";

const { machineOutSigningText } = protocol;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ws_login_approvals (owner TEXT NOT NULL, bot TEXT NOT NULL, version TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (owner, bot))`,
  `CREATE TABLE IF NOT EXISTS ws_login_nonces (machine TEXT NOT NULL, nonce TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (machine, nonce))`,
  `CREATE INDEX IF NOT EXISTS ws_login_nonces_at ON ws_login_nonces (at)`,
];

/** How far a request's time may be from this one's. */
export const LOGIN_SKEW_MS = 60_000;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const BOT = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const LOGIN_VERSION = /^[0-9a-f]{64}$/;
const NONCE = /^[A-Za-z0-9_-]{22}$/;
const METHOD = /^[A-Z]{3,7}$/;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** The approvals and the used nonces, on the object's SQL. */
export function loginApprovals(sql, now) {
  for (const statement of SCHEMA) sql.exec(statement);
  // Which of the two notes changed since, for the app to say. No rule reads them: `version` alone is what was approved.
  const columns = all(sql.exec("PRAGMA table_info(ws_login_approvals)")).map(({ name }) => name);
  for (const column of ["card", "environment"]) if (!columns.includes(column)) sql.exec(`ALTER TABLE ws_login_approvals ADD COLUMN ${column} TEXT`);
  return {
    /** The version of `bot` its owner last said yes to, or null. */
    approved(ownerId, bot) {
      if (typeof ownerId !== "string" || typeof bot !== "string") return null;
      return all(sql.exec("SELECT version FROM ws_login_approvals WHERE owner = ? AND bot = ?", ownerId, bot))[0]?.version ?? null;
    },
    /** That yes as the app says it: `{version, at, parts}`, or null. */
    given(ownerId, bot) {
      const row = all(sql.exec("SELECT version, at, card, environment FROM ws_login_approvals WHERE owner = ? AND bot = ?", String(ownerId ?? ""), String(bot ?? "")))[0];
      return row === undefined ? null : { version: row.version, at: row.at, parts: { card: row.card, environment: row.environment } };
    },
    /** Keeps the owner's yes to `version`, in place of any earlier one. False for anything malformed. */
    approve(ownerId, bot, version, parts = {}) {
      if (!ID.test(ownerId ?? "") || !BOT.test(bot ?? "") || !LOGIN_VERSION.test(version ?? "")) return false;
      const [card, environment] = [parts?.card, parts?.environment].map((part) => (LOGIN_VERSION.test(part ?? "") ? part : null));
      sql.exec("INSERT INTO ws_login_approvals (owner, bot, version, at, card, environment) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(owner, bot) DO UPDATE SET version = excluded.version, at = excluded.at, card = excluded.card, environment = excluded.environment", ownerId, bot, version, now(), card, environment);
      return true;
    },
    /** Takes the yes back: the bot's runs lose their logins at the next look, which an open answer's is within a second or two. */
    withdraw(ownerId, bot) {
      sql.exec("DELETE FROM ws_login_approvals WHERE owner = ? AND bot = ?", String(ownerId ?? ""), String(bot ?? ""));
    },
    /** Marks a nonce used; false when it was already. Kept until its request's time is no longer taken. */
    once(machineId, nonce) {
      sql.exec("DELETE FROM ws_login_nonces WHERE at < ?", now() - 3 * LOGIN_SKEW_MS);
      if (all(sql.exec("SELECT 1 AS yes FROM ws_login_nonces WHERE machine = ? AND nonce = ?", machineId, nonce)).length > 0) return false;
      sql.exec("INSERT INTO ws_login_nonces (machine, nonce, at) VALUES (?, ?, ?)", machineId, nonce, now());
      return true;
    },
  };
}

/**
 * The run `runId`'s logins, when it may use them on `machineId` at this moment; null otherwise. A run told to stop has
 * none from then on, though its row stays live until its computer says it is over: a computer may never say so.
 * `own`: the bot's own work and not a helper's. A bot's turn on Tex is kept as a helper with the turn it answers.
 */
function standing(machines, { machineId, runId }) {
  const machine = machines.get(machineId);
  const run = machines.run(runId);
  const logins = run?.logins;
  if (!machine || !logins || run.machineId !== machine.id || run.state === "ended" || run.stoppedAt !== undefined) return null;
  if (!Number.isSafeInteger(run.deadline) || run.deadline <= machines.now()) return null;
  if (!dedicatedTo(machine, logins.ownerId) || (!keptForAll(machine) && machine.loginEnvironment !== logins.environment)) return null;
  if (machines.logins.approved(logins.ownerId, logins.bot) !== logins.version) return null;
  return { ...logins, deadline: run.deadline, own: run.kind !== "helper" || run.turn !== undefined };
}

const refused = (code) => ({ ok: false, code });

/** The longest `live` is held, and how often it looks meanwhile: local reads, never a call. */
export const MAX_LIVE_WAIT_MS = 10_000;
const LIVE_LOOK_MS = 500;

/** Whether the run may still have its logins, held until it may not or `fields.waitMs` is up. */
async function live(machines, fields) {
  const until = Date.now() + Math.min(MAX_LIVE_WAIT_MS, Math.max(0, Number(fields.waitMs) || 0));
  while (standing(machines, fields) !== null) {
    const left = until - Date.now();
    if (left <= 0) return { ok: true };
    await new Promise((resolve) => setTimeout(resolve, Math.min(LIVE_LOOK_MS, left)));
  }
  return { ok: false };
}

/** One request's answer: `{ok, run}`, or the code its refusal carries. */
async function use(machines, fields) {
  const { machineId, runId, method, address, at, nonce, grantHash, signature } = fields;
  const machine = machines.get(machineId);
  const shaped = machine && ID.test(runId ?? "") && METHOD.test(method ?? "") && typeof address === "string" && Number.isSafeInteger(at) && NONCE.test(nonce ?? "") && LOGIN_VERSION.test(grantHash ?? "") && typeof signature === "string";
  if (!shaped || Math.abs(machines.now() - at) > LOGIN_SKEW_MS) return refused("unauthorized");
  if (!(await verifyEd25519(machine.publicKey, machineOutSigningText({ machineId, runId, method, address, at, nonce, grantHash }), signature))) return refused("unauthorized");
  // After the signature, so nobody without the key can use up a nonce; no wait between the look and the mark.
  if (!machines.logins.once(machineId, nonce)) return refused("unauthorized");
  const run = standing(machines, fields);
  if (run === null || run.grantHash !== grantHash) return refused("unknown_run");
  return { ok: true, run };
}

/** `ws.machine.logins` `{act}`. Who may ask was checked by the gateway: the app's owner to approve, its own door to use. */
export async function serveLogins(machines, fields) {
  if (fields.act === "use") return await use(machines, fields);
  if (fields.act === "live") return await live(machines, fields);
  if (fields.act === "approved") return { ok: true, version: null, ...machines.logins.given(fields.ownerId, fields.bot) };
  if (fields.act === "approve") return machines.logins.approve(fields.ownerId, fields.bot, fields.version, fields.parts) ? { ok: true } : refused("bad_call");
  if (fields.act === "withdraw") {
    machines.logins.withdraw(fields.ownerId, fields.bot);
    return { ok: true };
  }
  return refused("bad_call");
}
