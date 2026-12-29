/**
 * The person's yes to a bot's logins on their computer (docs/decisions/app-and-console/computer-logins.md), as three asks
 * of `/app/bots/run`:
 *
 * - `{op: "logins-status", bot}` → `{on, version, approved, changed, approvedAt, environment, environmentOwner?, hosts, repos, theirServer?, all?, byAll?, backAll?}`: the hash of the bot's
 *   card and environment as they are now, and of whether GitHub is offered there; whether that very version was approved, which of the two changed since an
 *   earlier yes, whose environment it is when it is another member's, when that yes was, the websites a login is added for, and the environment's
 *   repositories. Never a login. `theirServer` is true when the card names somebody else's server kept for every bot here.
 *   `all` is true where Approve is for every bot of theirs in the environment (their own server, kept for bots); `byAll`
 *   when such a yes holds now, and `changed` is then `others` for a card somebody else, or the app, saved since; `backAll`
 *   when taking it back takes back every bot's.
 * - `{op: "logins-approve", bot, version}` → `{ok}`: approves the version the person was shown. One that changed since
 *   is refused, so nobody approves words they did not see.
 * - `{op: "logins-withdraw", bot}` → `{ok}`: takes the yes back, from whatever version. A run that has logins loses them
 *   within 15 seconds (`http/loginOut.js`). It works with the switch off too, and for a card that can't be read or is gone.
 *
 * MCP defaults to one card. Only the person's own connection may explicitly request the app's scope with all: true.
 */

import { call } from "../machines/jobCalls.js";
import { readNoteForGateway } from "../tools/dispatch.js";
import { instructionServer, LOGIN_VERSION } from "../workspaceStore/loginRuns.js";
import { keptForAll } from "../workspaceStore/machineRoom.js";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { loginsFor, readForLogins } from "./computerLogins.js";

const OPS = new Set(["logins-status", "logins-approve", "logins-withdraw"]);
export const isLoginsAsk = (ask) => OPS.has(ask?.op);
export function validLoginsAsk(ask) {
  const approve = ask.op === "logins-approve";
  const all = Object.hasOwn(ask, "all");
  const keep = Object.hasOwn(ask, "keepInstructions");
  if (keep && (!approve || all || ask.keepInstructions !== true)) return false;
  if (all && (ask.all !== true || ask.op === "logins-status")) return false;
  if (Object.keys(ask).length !== (approve ? 3 : 2) + Number(all) + Number(keep)) return false;
  return !approve || (typeof ask.version === "string" && LOGIN_VERSION.test(ask.version));
}

const refused = (message) => [{ error: "refused", message }, 409];
const BUSY = "This couldn't be checked just now. Try again in a minute.";

/** What changed since the yes that `given` describes: `card`, `environment` or `both`, or `github` when neither note did: whether Context has GitHub access for it. One that can't be told is `both`. */
function changedOf(given, now) {
  const [card, environment] = ["card", "environment"].map((part) => given?.[part] !== now[part]);
  if (!card && !environment) return "github";
  return card && !environment ? "card" : environment && !card ? "environment" : "both";
}

/**
 * The server kept for every bot here that the card names: `own`, where one approval covers all of this person's bots in the
 * environment; `theirs`, whose owner could read what a run writes there and use its logins until it ends; null for none.
 */
async function serverOf(props, owner, { env, workspaceId, callWorkspace }) {
  const { computer } = botRunner.runSettings(props);
  if (computer === null || computer === botRunner.ANY_COMPUTER) return null;
  const found = await callWorkspace(env, workspaceId, "ws.machine.get", { id: computer });
  if (found?.ok && instructionServer(found.machine, owner) && !keptForAll(found.machine)) return "private";
  if (found?.ok !== true || !keptForAll(found.machine)) return null;
  return found.machine.ownerId === owner ? "own" : "theirs";
}

/** `card` is the asking person's own; `person` says the ask came from them, in the app. */
export async function loginsAct(ask, store, session, env, card, { person, mcpOwner = false, mcpPerson = false, computers, readNote = readNoteForGateway, callWorkspace = call, list }) {
  const withdraws = ask.op === "logins-withdraw";
  if (!withdraws && card === null) return refused("Add the bot first.");
  if (ask.op !== "logins-status" && !person && !mcpOwner) return refused(`Only the person themselves can ${withdraws ? "take this back" : "approve this"}, in Context's app. Give them a link to the bot's page.`);
  if (ask.all === true && !person && !mcpPerson) return refused("Only the owner's own connection can change shared approvals.");
  if (ask.keepInstructions && (!person && !mcpPerson || ask.all || ask.op !== "logins-approve")) return refused("Only the owner can retain access for instruction edits on one bot.");
  const shared = person || (mcpPerson && ask.all === true);
  const owner = store?.actor?.userId;
  const { workspaceId } = store?.actor ?? {};
  if (typeof owner !== "string" || owner === "" || owner !== session.actorUserId) return [{ error: "forbidden" }, 403];
  const of = { ownerId: owner, bot: ask.bot };
  if (withdraws) {
    // Before the notes are read: a card that can't be read must not keep its logins.
    const gone = await callWorkspace(env, workspaceId, "ws.machine.logins", { act: shared ? "withdraw" : "withdraw-one", ...of }).catch(() => null);
    if (gone?.ok && gone.shared) return [{ ok: true, warning: "Individual approval removed. Shared approvals remain. Check logins-status for effective access." }, 200];
    return gone?.ok === true ? [{ ok: true }, 200] : refused(BUSY);
  }
  const read = await readForLogins(card, { store, session, env, readNote, callWorkspace }).catch(() => ({ skip: "unread" }));
  if (read.skip) return refused(read.skip === "unread" ? BUSY : "The bot's card or its environment can't be read. Check both, then try again.");
  if (ask.op === "logins-status") {
    const kept = await callWorkspace(env, workspaceId, "ws.machine.logins", { act: "approved", ...of, wide: read.wide }).catch(() => null);
    if (kept?.ok !== true) return refused(BUSY);
    const logins = await loginsFor(store, read.environment, env, list === undefined ? {} : { list }).catch(() => undefined);
    if (logins === undefined) return refused(BUSY);
    const server = await serverOf(read.props, owner, { env, workspaceId, callWorkspace }).catch(() => undefined);
    if (server === undefined) return refused(BUSY);
    // Where one approval covers all of this person's bots, it is what is shown; elsewhere each bot has its own.
    const all = server === "own" && read.wide !== undefined;
    const byAll = all && Number.isSafeInteger(kept.all);
    const approved = (byAll && !kept.others) || kept.version === read.exactVersion ||
      (read.instruction && kept.instructionScope === read.version && read.version === read.instruction.scope) === true;
    // One approved with the others has no yes of its own to compare: what ended theirs is the environment.
    const before = all && !byAll && typeof kept.version !== "string" && Number.isSafeInteger(kept.before) ? kept.before : null;
    const changed = approved ? null : byAll ? "others" : before !== null ? "environment" : typeof kept.version !== "string" ? null : changedOf(kept.parts, read.parts);
    return [{ on: true, version: read.exactVersion, ...(read.instruction && (server === "own" || server === "private") ? { keepInstructions: approved && kept.instructionScope === read.instruction.scope } : {}), approved, changed, approvedAt: byAll ? kept.all : before !== null ? before : Number.isSafeInteger(kept.at) ? kept.at : null, environment: read.environment?.name ?? null, ...(read.environment?.payer ? { environmentOwner: `@${read.environment.owner}` } : {}), hosts: read.environment?.flash ? ["openrouter.ai", ...logins.hosts.filter((host) => host !== "api.anthropic.com")] : logins?.hosts ?? [], repos: read.environment?.repos ?? [], ...(server === "theirs" ? { theirServer: true } : {}), ...(all && (person || mcpPerson) ? { all: true } : {}), ...(byAll ? { byAll: true } : {}), ...(kept.any === true ? { backAll: true } : {}) }, 200];
  }
  if (read.exactVersion !== ask.version) return refused("The bot's card or its environment changed since you opened this. Look at it again, then approve.");
  const server = await serverOf(read.props, owner, { env, workspaceId, callWorkspace }).catch(() => undefined);
  if (server === undefined) return refused(BUSY);
  const all = server === "own" && read.wide !== undefined;
  if (ask.keepInstructions && ((server !== "own" && server !== "private") || !read.instruction)) return refused("Instruction changes require a paid bot on your own dedicated server.");
  if (ask.all === true && !all) return refused("Shared approval requires your own server and an eligible environment. Check logins-status again.");
  const kept = await callWorkspace(env, workspaceId, "ws.machine.logins", { act: "approve", ...of, version: ask.version, parts: read.parts, ...(ask.keepInstructions ? { instruction: read.instruction } : {}), ...(all && shared ? { wide: read.wide } : {}) }).catch(() => null);
  if (kept?.ok !== true) return refused(BUSY);
  // A run that waits for this starts now; one nobody could tell starts at its next try.
  await computers({ action: "approved", bot: ask.bot, owner: card.owner }).catch(() => null);
  return [{ ok: true }, 200];
}
