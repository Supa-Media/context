/**
 * `tex_bot_box`: A HELPER IN A BOT'S OWN BOX, FOR TEX'S OWN WORKER (SUPA-367,
 * `docs/decisions/app-and-console/bot-box-helpers.md`). Tex's own box has no internet, so a bot's coding helper can't push
 * from there. It runs where the bot's helpers always have: the bot's environment, with its sign-in, repositories and
 * network (`infra/bot-runner/src/texHelpers.js`).
 *
 * An action of the Tex service's door (`session.js` `callTexAction`), never a tool and with no public route: a helper in
 * the box works on a grant of the same bot, and must not be able to start, message or stop the ones beside it.
 *
 *   - `assign` starts one part of a job, `deliver` hands it a message: for a bot that runs on Tex, both flags on.
 *   - `status` says how it is, with its pull request read from GitHub. `cancel` is ok once nothing of it runs. Neither
 *     asks for the card or a flag: a bot paused or moved mid-job, or a flag turned off, must not leave one nobody can stop.
 *
 * WHO MAY ASK. A bot's own live run grant, for itself. The workspace, the bot and its person come from that grant and the
 * card it reads, never from the call, so there is nothing to name another bot with; a run id of another's is "gone".
 */

import { runnerCard } from "../botRunner/cards.js";
import { environmentOf } from "../botRunner/environment.js";
import { cardOnOurModels } from "../botRunner/onTex.js";
import { pullState } from "../botRunner/pullState.js";
import { callRunner, runnerBound } from "../botRunner/runnerClient.js";
import { botOfRun, ownBotCard, texBotCard } from "../botRunner/texBotCard.js";
import { flagOn } from "../flags.js";
import { hasScope, SCOPE_READ, SCOPE_WRITE } from "../session.js";
import { readNoteForGateway } from "./dispatch.js";
import { toolError } from "./results.js";

export const BOT_BOX_ACTION = "tex_bot_box";
/** Longer than a stop in the box takes, which an `assign` of a later part waits for too. */
const TIMEOUT_MS = 45_000;
const KEYS = {
  assign: ["jobId", "part", "title", "brief", "size", "tool", "resumeSession", "deadline"],
  status: ["runId"],
  deliver: ["runId", "messageId", "text", "from"],
  cancel: ["runId", "jobId", "part", "reason"],
};
const SHAPE = `${BOT_BOX_ACTION} takes { op: "assign", jobId, part, brief, title?, size?, tool?, resumeSession?, deadline? }, { op: "status", runId }, { op: "deliver", runId, messageId, text, from? } or { op: "cancel", runId } (or jobId and part). Pass one of those, then try again.`;

const ok = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });
const no = (error) => ok({ ok: false, error });

function log(fields) {
  try {
    console.log(JSON.stringify({ event: "tex_bot_box", ...fields }));
  } catch {
    // Logging never breaks the answer.
  }
}

/** One `tex_bot_box` call on the door's session and store. The runner checks every field again (`texAsks.js`). */
export async function texBotBoxAction(store, session, args, { env = null } = {}, deps = {}) {
  const { call = callRunner, readNote = readNoteForGateway, findCard = runnerCard, pull = pullState } = deps;
  const bot = botOfRun(session);
  if (bot === null || !hasScope(session, SCOPE_READ) || !hasScope(session, SCOPE_WRITE)) return toolError(`${BOT_BOX_ACTION} answers a bot's own run. Use that run's grant, then try again.`);
  const { op, ...ask } = args !== null && typeof args === "object" && !Array.isArray(args) ? args : {};
  if (typeof op !== "string" || !Object.hasOwn(KEYS, op) || Object.keys(ask).some((key) => !KEYS[op].includes(key))) return toolError(SHAPE);
  if (!runnerBound(env)) return no("offline");
  const who = { workspaceId: session.workspaceId, bot };
  let card = null;
  if (op === "assign" || op === "deliver") {
    // Without a grant for each run, the box's own would end the one this call came with.
    // A card on Tex with an engine of its own has its box to itself, so Tex starts nothing in it (`cardOnOurModels`).
    const found = await texBotCard(store, session, bot, { readNote, findCard, on: flagOn(session, "bots.on-tex") && flagOn(session, "bots.grant-per-run") });
    if (found.card === undefined || !cardOnOurModels(found.card)) {
      const why = found.why ?? "not on tex";
      log({ op, ...who, refused: why });
      // A card that couldn't be read is asked for again; anything else is an answer.
      return no(why === "unread" ? "busy" : why.replaceAll(" ", "_"));
    }
    card = found.card;
  }
  // Why it was stopped is Tex's to keep.
  delete ask.reason;
  const said = await call(env, `/tex/${op}`, { ...who, ...(op === "assign" ? { owner: card.owner, botName: card.name } : {}), ...ask }, { timeoutMs: TIMEOUT_MS });
  if (said?.status === 400) return toolError(SHAPE);
  if (said === null || said.status !== 200 || typeof said.ok !== "boolean") {
    log({ op, ...who, refused: "no answer" });
    return no("no_answer");
  }
  const { status: _status, ...answer } = said;
  log({ op, ...who, ok: answer.ok, ...(answer.ok ? {} : { refused: answer.error }) });
  if (op !== "status" || !answer.run?.pr) return ok(answer);
  return ok({ ...answer, run: { ...answer.run, pull: await pullOf() } });

  /** Its pull request, where the bot's environment lists the repository; null when it can't be told just now. */
  async function pullOf() {
    try {
      const own = await ownBotCard(store, session, bot, { readNote, findCard });
      if (own.card === undefined) return null;
      const { environment } = await environmentOf(own.card, { store, session, readNote });
      return await pull(env, { workspaceId: session.workspaceId, pull: answer.run.pr, repos: environment?.repos });
    } catch {
      return null;
    }
  }
}
