/**
 * A bot's own run on Tex, counted against its card's `daily_limit` (SUPA-367; the rows are `workspaceStore/botSpend.js`).
 * The box counts its runs itself; a run on Tex spends through this gateway, so the gateway counts it, before and after
 * each model call. The prices and weights are the box's (`infra/bot-runner/src/ledger.js` `usageCost`).
 */

import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { sha256Hex } from "../controlPlane/client.js";
import { objectReader } from "../store/objectLookup.js";
import { workspaceClient } from "../workspaceStore/api.js";
import { speakersOf } from "../tools/notes/botCards.js";
import { asPerson, botOfRun } from "./texBotCard.js";

const { modelOf } = botRunner;
/** What a model with no list price is counted at, so it is never free. */
const UNLISTED = modelOf("claude-opus-5-6");
const count = (value) => (Number.isFinite(value) && value > 0 ? value : 0);

/** Millionths of a dollar at list price. `usage` is `{input, output, cacheRead, cacheWrite}` in tokens. */
export function spendMicroUsd(model, usage) {
  const id = String(model ?? "").replace(/^anthropic\//, "").replace(/-\d{8}$/, "");
  const price = modelOf(id) ?? UNLISTED;
  const tokensIn = count(usage?.input) + 1.25 * count(usage?.cacheWrite) + 0.1 * count(usage?.cacheRead);
  return Math.ceil(tokensIn * price.inPerM + count(usage?.output) * price.outPerM);
}

/**
 * The running bot's own count: `check()` → `{over, until}`, `add(model, usage)` → nothing. Each throws when it couldn't
 * be read or written, or the bot is not its person's any more, and the caller then runs or hands back nothing.
 */
export function botSpendOf(store, session) {
  const bot = botOfRun(session);
  const ask = async (op, fields = {}) => {
    const reader = bot === null ? null : objectReader(store?.objectReading ?? {});
    if (reader === null || reader.judged.audience !== "member" || typeof reader.client.botSpend?.[op] !== "function") throw new Error("no count here");
    const answer = await reader.client.botSpend[op]({ ...fields, ...reader.judged, bot, handles: speakersOf(await asPerson(store, session, bot)) });
    if (reader.settledBehind(answer) || answer?.served !== true || typeof answer.bot !== "string") throw new Error("not counted");
    return answer;
  };
  return {
    async check() {
      const { over, until } = await ask("check", { run: await sha256Hex(String(session?.accessToken ?? "")) });
      return { over: over === true, until };
    },
    async add(model, usage, botReport) {
      await ask("add", { microUsd: spendMicroUsd(model, usage), ...(botReport ? { key: `tex:${botReport}` } : {}) });
    },
  };
}

/**
 * The same count for the gateway's own use, where there is no session: what a helper spent in the bot's box, which its
 * runner reports. The caller has already matched `owner` and `bot` to the run it is about; nothing here comes from a
 * person's or a model's call. `own` says so: with no person to name, a workspace that keeps its own members would
 * otherwise judge the call as nobody's and count nothing.
 */
async function askHere(env, workspaceId, op, { owner, bot, ...fields }) {
  const client = workspaceClient(env, workspaceId);
  const handle = String(owner ?? "").replace(/^@/, "");
  if (client === null || handle === "") throw new Error("no count here");
  const answer = await client.botSpend[op]({ ...fields, own: true, scope: "private", groups: [], audience: "member", bot, handles: [`@${handle}`] });
  if (answer?.served !== true || typeof answer.bot !== "string") throw new Error("not counted");
  return answer;
}

/** `{usd, limitUsd, over, until}` for `owner`'s `bot` today. Throws when it can't be read: never nothing spent. */
export async function botSpentHere(env, workspaceId, { owner, bot }, { box = false } = {}) {
  const { usd, limitUsd, over, until, agentCacheFloor } = await askHere(env, workspaceId, "check", { owner, bot, ...(box ? { box } : {}) });
  return { usd, limitUsd, over, until, ...(agentCacheFloor == null ? {} : { agentCacheFloor }) };
}

/**
 * What all the bots here may still spend today (`workspaceStore/botsTotal.js`): `{totalUsd, paidUsd, leftUsd}`, or null
 * when no total is set, or none can be: the notes aren't in the workspace's object. Throws when it can't be read.
 */
export async function botsTotalHere(env, workspaceId, { owner, bot }) {
  const client = workspaceClient(env, workspaceId);
  if (client === null) throw new Error("not read");
  const answer = await client.botSpend.check({ own: true, total: true, scope: "private", groups: [], audience: "member", bot, handles: [`@${String(owner ?? "").replace(/^@/, "")}`] });
  // A workspace whose notes aren't in its object has no total; anything else not served with `total` is unread.
  if (answer?.served === false && answer.reason === "no_object") return null;
  if (answer?.served !== true || typeof answer.bot !== "string" || !Object.hasOwn(answer, "total")) throw new Error("not read");
  return answer.total ?? null;
}

/** Counts `usd` on the bot alone, never its person's allowance. `key` names the report: sent twice, it counts once. `use` counts it on the run's projects too (`workspaceStore/projectUse.js`). */
export async function countBotSpend(env, workspaceId, { owner, bot, usd, key, use }) {
  if (!(Number.isFinite(usd) && usd >= 0) || typeof key !== "string" || key === "") throw new Error("not a spend");
  const counted = await askHere(env, workspaceId, "add", { owner, bot, microUsd: Math.ceil(usd * 1e6), key, ...(use === undefined ? {} : { use }) });
  return { usd: counted.usd };
}

/**
 * Counts one answer of a run in the bot's box on its projects, and nothing on its daily limit, which the box keeps
 * itself. `use` is `{part, run, named, fresh, cacheWrite, cacheRead, output, microUsd}`: `named` are projects' folders, and
 * the first answer of a `run` counts it.
 */
export async function countBoxUse(env, workspaceId, { owner, bot, key, use }) {
  if (typeof key !== "string" || key === "" || use === null || typeof use !== "object") throw new Error("not a use");
  await askHere(env, workspaceId, "add", { owner, bot, microUsd: 0, key, use });
}

/** One provider dispatch. The workspace keeps its identity even if the run ends before settlement. */
export function flashSpendHere(env, workspaceId, { owner, bot, cardId, ownerId, version, grantHash }, { runId, nonce }) {
  const send = async (act, amounts = {}) => {
    const result = await askHere(env, workspaceId, "flash", { owner, bot, cardId, ownerId, version, grantHash, runId, nonce, act, ...amounts });
    if (result.bot !== cardId) throw new Error("Wrong Flash charge");
    return result;
  };
  return {
    async begin() {
      const result = await send("begin");
      if (result.conflict) {
        console.log(JSON.stringify({ event: "flash_dispatch_blocked", workspaceId, runId: result.conflict, status: result.status }));
        throw Object.assign(new Error("Flash dispatch already recorded"), { code: "charge_unconfirmed" });
      }
      return result.accepted === true;
    },
    async settle(usd, tokens) {
      if (!Number.isFinite(usd) || usd <= 0) throw new Error("No confirmed charge");
      const result = await send("settle", { microUsd: Math.ceil(usd * 1e6), tokens });
      if (result.status !== "settled") throw new Error("Unconfirmed Flash charge");
      return result;
    },
    async ambiguous({ cause, http, fingerprint } = {}) {
      console.log(JSON.stringify({ event: "flash_reconciliation_needed", workspaceId, runId }));
      return await send("ambiguous", { cause, http, fingerprint });
    },
    cancel: () => send("cancel"),
  };
}
