/**
 * The person's yes to a bot's logins on their computer (docs/decisions/app-and-console/computer-logins.md), as two asks
 * of `/app/bots/run`:
 *
 * - `{op: "logins-status", bot}` → `{on, version, approved, environment}`: the hash of the bot's card and environment as
 *   they are now, and of whether GitHub is offered there; and whether that very version was approved.
 * - `{op: "logins-approve", bot, version}` → `{ok}`: approves the version the person was shown. One that changed since
 *   is refused, so nobody approves words they did not see.
 *
 * Approving is the person's alone, in the app. A bot, and any app they connected, writes notes as that same person, so
 * neither who last saved a note nor whose connection asks can stand for their yes.
 */

import { computerLoginsOn } from "../machines/ownComputers.js";
import { call } from "../machines/jobCalls.js";
import { readNoteForGateway } from "../tools/dispatch.js";
import { LOGIN_VERSION } from "../workspaceStore/loginRuns.js";
import { readForLogins } from "./computerLogins.js";

const OPS = new Set(["logins-status", "logins-approve"]);
export const isLoginsAsk = (ask) => OPS.has(ask?.op);
export const validLoginsAsk = (ask) => Object.keys(ask).length === (ask.op === "logins-approve" ? 3 : 2) && (ask.op === "logins-status" || (typeof ask.version === "string" && LOGIN_VERSION.test(ask.version)));

const refused = (message) => [{ error: "refused", message }, 409];
const BUSY = "This couldn't be checked just now. Try again in a minute.";

/** `card` is the asking person's own; `person` says the ask came from them, in the app. */
export async function loginsAct(ask, store, session, env, card, { person, computers, readNote = readNoteForGateway, callWorkspace = call }) {
  if (!computerLoginsOn(session)) return [{ on: false }, 200];
  if (card === null) return refused("Add the bot first.");
  if (ask.op === "logins-approve" && !person) return refused("Only the person themselves can approve this, in Context's app. Give them a link to the bot's page.");
  const owner = store?.actor?.userId;
  const { workspaceId } = store?.actor ?? {};
  if (typeof owner !== "string" || owner === "" || owner !== session.actorUserId) return [{ error: "forbidden" }, 403];
  const read = await readForLogins(card, { store, session, env, readNote }).catch(() => ({ skip: "unread" }));
  if (read.skip) return refused(read.skip === "unread" ? BUSY : "The bot's card or its environment can't be read. Check both, then try again.");
  const of = { ownerId: owner, bot: ask.bot };
  if (ask.op === "logins-status") {
    const kept = await callWorkspace(env, workspaceId, "ws.machine.logins", { act: "approved", ...of }).catch(() => null);
    if (kept?.ok !== true) return refused(BUSY);
    return [{ on: true, version: read.version, approved: kept.version === read.version, environment: read.environment?.name ?? null }, 200];
  }
  if (read.version !== ask.version) return refused("The bot's card or its environment changed since you opened this. Look at it again, then approve.");
  const kept = await callWorkspace(env, workspaceId, "ws.machine.logins", { act: "approve", ...of, version: ask.version }).catch(() => null);
  if (kept?.ok !== true) return refused(BUSY);
  // A run that waits for this starts now; one nobody could tell starts at its next try.
  await computers({ action: "approved", bot: ask.bot, owner: card.owner }).catch(() => null);
  return [{ ok: true }, 200];
}
