/**
 * Which runs on a kept computer may have the environment's logins added to their requests, decided by the workspace
 * object (docs/decisions/app-and-console/computer-logins.md). The object holds everything the answer hangs on: the
 * computer's key and mark, the run, and the person's yes to the exact card and environment the run was started from.
 *
 * - `approve` keeps that yes: one version for each person and bot and, on the person's own server kept for bots, one for all
 *   of their bots in that environment. The gateway takes it from the person in the app alone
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
import { boxesRuns, dedicatedTo, keptForAll, takesLogins } from "./machineRoom.js";
import { verifyEd25519 } from "./machineSockets.js";
import { noteSavers } from "./noteSavers.js";
import { usedFor } from "./projectUse.js";

const { machineOutSigningText } = protocol;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ws_login_approvals (owner TEXT NOT NULL, bot TEXT NOT NULL, version TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (owner, bot))`,
  `CREATE TABLE IF NOT EXISTS ws_login_approvals_all (owner TEXT NOT NULL, environment TEXT NOT NULL, version TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (owner, environment))`,
];

// The nonce itself is the key. A separate rowid would write a third entry on each use.
const NONCES = [
  `CREATE TABLE IF NOT EXISTS ws_login_nonces (machine TEXT NOT NULL, nonce TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (machine, nonce)) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS ws_login_nonces_at ON ws_login_nonces (at)`,
];

/** How far a request's time may be from this one's. */
export const LOGIN_SKEW_MS = 60_000;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const BOT = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const LOGIN_VERSION = /^[0-9a-f]{64}$/;
const NONCE = /^[A-Za-z0-9_-]{22}$/;
const METHOD = /^[A-Z]{3,7}$/;

/** A person's own by its name, another member's with whose it is (`botRunner/workspaceEnvironments.js` `keyOf`). */
const ENVIRONMENT = /^([a-z0-9][a-z0-9._-]{0,63}\/)?[a-z0-9][a-z0-9-]{0,39}$/;
/** What one approval names, and the card's note it is asked about: `readForLogins`'s `wide`. */
const validWide = (wide) => wide !== null && typeof wide === "object" && ENVIRONMENT.test(wide.environment ?? "") && LOGIN_VERSION.test(wide.version ?? "") && typeof wide.note === "string" && wide.note !== "";

export const instructionServer = (machine, owner) => !!machine && machine.ownerId === owner && boxesRuns(machine) && dedicatedTo(machine, owner);

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** The approvals and the used nonces, on the object's SQL. `isMember`: whether an account belongs to this workspace now; where nobody can say, none does. */
export function loginApprovals(sql, now, savers = noteSavers(sql, now), isMember = () => false) {
  for (const statement of SCHEMA) sql.exec(statement);
  for (const statement of NONCES) sql.exec(statement);
  let hasRowId = all(sql.exec("PRAGMA index_xinfo('ws_login_nonces_at')")).some(({ cid }) => cid === -1);
  // Which of the two notes changed since, for the app to say. No rule reads them: `version` alone is what was approved.
  const columns = all(sql.exec("PRAGMA table_info(ws_login_approvals)")).map(({ name }) => name);
  for (const column of ["card", "environment", "instruction_scope"]) if (!columns.includes(column)) sql.exec(`ALTER TABLE ws_login_approvals ADD COLUMN ${column} TEXT`);
  /** When the owner approved all their bots in `wide`'s environment, as it is now; null when they did not. */
  const allAt = (ownerId, wide) => (validWide(wide) ? (all(sql.exec("SELECT at FROM ws_login_approvals_all WHERE owner = ? AND environment = ? AND version = ?", String(ownerId ?? ""), wide.environment, wide.version))[0]?.at ?? null) : null);
  /** When they approved an earlier state of that environment, which this one replaced; null when they did not. */
  const beforeAt = (ownerId, wide) => (validWide(wide) ? (all(sql.exec("SELECT at FROM ws_login_approvals_all WHERE owner = ? AND environment = ? AND version <> ?", String(ownerId ?? ""), wide.environment, wide.version))[0]?.at ?? null) : null);
  const anyAll = (ownerId) => all(sql.exec("SELECT 1 AS yes FROM ws_login_approvals_all WHERE owner = ? LIMIT 1", String(ownerId ?? ""))).length > 0;
  const approvals = {
    savers,
    isMember,
    /**
     * Whether the owner's one approval for all their bots in that environment holds on `machine`: their own server, kept
     * for bots, where each run has its own box. Anywhere else each bot is approved by itself.
     */
    allHere: (machine, ownerId, wide) => keptForAll(machine) && machine.ownerId === ownerId && allAt(ownerId, wide) !== null,
    /** Whether `bot` may start on `machine` as `ask` says it is: approved word for word, or by the one approval and with nobody else's hand in its card. */
    covers(machine, bot, { version, wide, starting, flashCard }) {
      if (version !== undefined && approvals.approved(bot.ownerId, bot.name) === version) return true;
      if (approvals.retained(machine, bot.ownerId, bot.name, version)) {
        return !starting || (!!flashCard && savers.current(flashCard.cardId, flashCard.cardEtag) && savers.onlyBy(flashCard.cardId, bot.ownerId));
      }
      return version !== undefined && approvals.allHere(machine, bot.ownerId, wide) && savers.onlyBy(wide.note, bot.ownerId);
    },
    /** For the app: `{all, before, others, any}`, when the one approval was given, or was for the environment before it changed, whether somebody else saved the card since it was last settled, and whether there is one in any environment. */
    givenAll: (ownerId, wide) => ({ ...(validWide(wide) ? { all: allAt(ownerId, wide), before: beforeAt(ownerId, wide), others: !savers.onlyBy(wide.note, ownerId) } : { all: null, before: null, others: false }), any: anyAll(ownerId) }),
    /** Keeps the owner's yes to every bot of theirs in the environment as it is, and to the card they were shown. */
    approveAll(ownerId, wide) {
      if (!ID.test(ownerId ?? "") || !validWide(wide)) return false;
      sql.exec("INSERT INTO ws_login_approvals_all (owner, environment, version, at) VALUES (?, ?, ?, ?) ON CONFLICT(owner, environment) DO UPDATE SET at = CASE WHEN version = excluded.version THEN at ELSE excluded.at END, version = excluded.version", ownerId, wide.environment, wide.version, now());
      return true;
    },
    /** The version of `bot` its owner last said yes to, or null. */
    approved(ownerId, bot) {
      if (typeof ownerId !== "string" || typeof bot !== "string") return null;
      return all(sql.exec("SELECT version FROM ws_login_approvals WHERE owner = ? AND bot = ?", ownerId, bot))[0]?.version ?? null;
    },
    /** That yes as the app says it: `{version, at, parts}`, or null. */
    given(ownerId, bot) {
      const row = all(sql.exec("SELECT version, at, card, environment, instruction_scope FROM ws_login_approvals WHERE owner = ? AND bot = ?", String(ownerId ?? ""), String(bot ?? "")))[0];
      return row === undefined ? null : { version: row.version, at: row.at, ...(row.instruction_scope?.endsWith(":" + row.version + ":" + row.at) ? { instructionScope: row.instruction_scope.split(":")[0] } : {}), parts: { card: row.card, environment: row.environment } };
    },
    /** Keeps the owner's yes to `version`, in place of any earlier one. False for anything malformed. */
    approve(ownerId, bot, version, parts = {}, instruction = null) {
      if (!ID.test(ownerId ?? "") || !BOT.test(bot ?? "") || !LOGIN_VERSION.test(version ?? "")) return false;
      const [card, environment] = [parts?.card, parts?.environment].map((part) => (LOGIN_VERSION.test(part ?? "") ? part : null));
      // Bind to this approval even if an older writer replaces only the original columns.
      const at = now();
      sql.exec("INSERT INTO ws_login_approvals (owner, bot, version, at, card, environment, instruction_scope) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(owner, bot) DO UPDATE SET version = excluded.version, at = excluded.at, card = excluded.card, environment = excluded.environment, instruction_scope = excluded.instruction_scope", ownerId, bot, version, at, card, environment, instruction ? instruction + ":" + version + ":" + at : null);
      return true;
    },
    /**
     * Takes the yes back: the bot's runs lose their logins at the next look, which an open answer's is within a second or
     * two. One approval was for all of the person's bots, so where there is one, every yes of theirs goes with it. The
     * environment isn't asked for: a card that can't be read must not keep its logins.
     */
    withdraw(ownerId, bot, single = false) {
      if (!single && anyAll(ownerId)) {
        sql.exec("DELETE FROM ws_login_approvals_all WHERE owner = ?", ownerId);
        sql.exec("DELETE FROM ws_login_approvals WHERE owner = ?", ownerId);
      }
      sql.exec("DELETE FROM ws_login_approvals WHERE owner = ? AND bot = ?", String(ownerId ?? ""), String(bot ?? ""));
    },
    retained(machine, owner, bot, scope) {
      return LOGIN_VERSION.test(scope ?? "") && instructionServer(machine, owner) && approvals.given(owner, bot)?.instructionScope === scope;
    },
    /** Marks a nonce used; false when it was already. Kept until its request's time is no longer taken. */
    once(machineId, nonce) {
      sql.exec("DELETE FROM ws_login_nonces WHERE at < ?", now() - 3 * LOGIN_SKEW_MS);
      // On old objects wait for a quiet interval. Never copy, discard or shorten the life of a live nonce.
      // This is synchronous with expiry and insertion. A rollback reads the very same names and columns.
      // full-scan-ok: LIMIT 1 reads at most the first index entry on a legacy table to prove it is empty.
      if (hasRowId && sql.exec("SELECT 1 FROM ws_login_nonces LIMIT 1").toArray().length === 0) {
        sql.exec("DROP TABLE ws_login_nonces");
        for (const statement of NONCES) sql.exec(statement);
        hasRowId = false;
      }
      if (all(sql.exec("SELECT 1 AS yes FROM ws_login_nonces WHERE machine = ? AND nonce = ?", machineId, nonce)).length > 0) return false;
      sql.exec("INSERT INTO ws_login_nonces (machine, nonce, at) VALUES (?, ?, ?)", machineId, nonce, now());
      return true;
    },
  };
  return approvals;
}

/**
 * The run `runId`'s logins, when it may use them on `machineId` at this moment; null otherwise. A run told to stop has
 * none from then on, though its row stays live until its computer says it is over: a computer may never say so.
 * `own`: the bot's own work and not a helper's. A bot's turn on Tex is kept as a helper with the turn it answers.
 */
export function standing(machines, { machineId, runId }) {
  const machine = machines.get(machineId);
  const run = machines.run(runId);
  const logins = run?.logins;
  if (!machine || !logins || run.machineId !== machine.id || run.state === "ended" || run.stoppedAt !== undefined) return null;
  if (!Number.isSafeInteger(run.deadline) || run.deadline <= machines.now()) return null;
  if (!takesLogins(machine, logins.ownerId) || (!keptForAll(machine) && machine.loginEnvironment !== logins.environment)) return null;
  // One started under the one approval goes on when its card changes, as one approved word for word does; a changed environment, or the yes taken back, ends it.
  if (machines.logins.approved(logins.ownerId, logins.bot) !== logins.version && !(logins.flash && machines.logins.retained(machine, logins.ownerId, logins.bot, logins.version)) && !machines.logins.allHere(machine, logins.ownerId, logins.wide)) return null;
  // Flash authorization must end with membership even if the saved
  // per-card approval record has not yet been withdrawn.
  if (logins.flash && !machines.logins.isMember(logins.ownerId)) return null;
  // Another member's environment is theirs to lend only while they belong here.
  if (logins.payer !== undefined && !machines.logins.isMember(logins.payer)) return null;
  return { ...logins, deadline: run.deadline, use: usedFor(run), own: run.kind !== "helper" || run.turn !== undefined };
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
export async function serveLogins(machines, fields, { userOf = () => null } = {}) {
  if (fields.act === "whose") {
    // The member whose environment a card names, or null: nobody here has that name, or not any more.
    const userId = typeof fields.handle === "string" ? userOf(fields.handle) : null;
    return { ok: true, userId: userId !== null && machines.logins.isMember(userId) ? userId : null };
  }
  if (fields.act === "use") return await use(machines, fields);
  if (fields.act === "live") return await live(machines, fields);
  if (fields.act === "approved") return { ok: true, version: null, ...machines.logins.given(fields.ownerId, fields.bot), ...machines.logins.givenAll(fields.ownerId, fields.wide) };
  if (fields.act === "instruction-version" || (fields.act === "approve" && fields.instruction)) {
    const { machineId, note, etag, scope } = fields.instruction ?? {};
    const machine = machineId && machines.get(machineId);
    const { ownerId, bot } = fields;
    const saved = machines.logins.savers;
    if (!instructionServer(machine, ownerId) || !LOGIN_VERSION.test(scope ?? "") ||
        !saved.current(note, etag) || fields.wide !== undefined) return refused("bad_call");
    if (fields.act === "instruction-version") {
      const version = saved.onlyBy(note, ownerId) && machines.logins.retained(machine, ownerId, bot, scope) ? scope : null;
      return { ok: true, version };
    }
  }
  if (fields.act === "approve") {
    if (!machines.logins.approve(fields.ownerId, fields.bot, fields.version, fields.parts, fields.instruction?.scope)) return refused("bad_call");
    if (fields.instruction) machines.logins.savers.settle(fields.instruction.note, fields.ownerId, fields.instruction.etag);
    if (fields.wide !== undefined && !machines.logins.approveAll(fields.ownerId, fields.wide)) return refused("bad_call");
    if (fields.wide !== undefined) machines.logins.savers.settle(fields.wide.note, fields.ownerId, fields.wide.etag);
    return { ok: true };
  }
  if (fields.act === "withdraw" || fields.act === "withdraw-one") {
    const single = fields.act === "withdraw-one";
    machines.logins.withdraw(fields.ownerId, fields.bot, single);
    if (single && machines.logins.givenAll(fields.ownerId).any) return { ok: true, shared: true };
    return { ok: true };
  }
  return refused("bad_call");
}
