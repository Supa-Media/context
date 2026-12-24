/**
 * `bot_run` for a bot on Tex's side (SUPA-367, `docs/decisions/app-and-console/bot-door.md`), through the app's
 * `/app/bots/run` and the MCP door alike (`appRoute.js` `runAct`), so what the bot's page does an agent does:
 *
 * - `{op: "move", bot, to: "tex" | "runner"}` → `{ok, changed, system, choice, onlyMine, problems}`: which system runs
 *   the bot, by its card's `system:` line and nothing else. Its run now, mail and history are not touched. To Tex needs
 *   `bots.on-tex` and a bot Context runs; back to the runner is always allowed, flag or no flag, so a bad bot can return.
 * - `{op: "work", bot}` → `{threads}`: the bot's work list (`texContract/workList.cjs`), which Tex keeps.
 * - `{op: "work-act", bot, id, do: "stop" | "restart" | "answer" | "approve", text?}` → `{ok, threads}`: one thread,
 *   acted on in Tex (`botDoor.cjs`). `text` is what an answer says, and may say what a restart does differently.
 *
 * A move and an act on a thread are the person's own, in the app or on an owner connection no bot is bound to: a bot
 * neither moves itself nor approves its own work. The list is read by any connection of theirs. These ask nothing of the
 * runner, so they answer where the runner is off.
 */

import { BOT_WORK_OPS, BOT_WORK_WHYS, MAX_WORK_TEXT } from "../../../../packages/shared/src/texContract/botDoor.cjs";
import { engineLinesOf } from "../../../../packages/shared/src/texContract/engineChoice.cjs";
import { THREAD_ID, workListOf } from "../../../../packages/shared/src/texContract/workList.cjs";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { flagOn } from "../flags.js";
import { loadPrivacyState } from "../privacy/state.js";
import { hasScope, SCOPE_WRITE } from "../session.js";
import { change } from "../tools/notes/setArea.js";
import { ownBotCard } from "./texBotCard.js";

const FIELDS = {
  move: ["to"],
  work: [],
  "work-act": ["id", "do", "text"],
};
export const TEX_SIDE_OPS = Object.freeze(Object.keys(FIELDS));
const SYSTEMS = ["tex", "runner"];
/** What a person does to one thread, and the ones that take words. */
const DOES = BOT_WORK_OPS.filter((op) => op !== "list");
const TAKES_TEXT = ["answer", "restart"];
/** Tex's object answers from its own storage; past this it is not answering. */
const WORK_TIMEOUT_MS = 15_000;

export const isTexSideAsk = (ask) => ask !== null && typeof ask === "object" && Object.hasOwn(FIELDS, ask.op ?? "");

/** The ask's shape: its own keys only, a known system, a thread's id, and words where they are taken. */
export function validTexSideAsk(ask) {
  const fields = FIELDS[ask.op];
  if (Object.keys(ask).some((key) => key !== "op" && key !== "bot" && !fields.includes(key))) return false;
  if (fields.includes("to") && !SYSTEMS.includes(ask.to)) return false;
  if (ask.op !== "work-act") return true;
  if (typeof ask.id !== "string" || !THREAD_ID.test(ask.id) || !DOES.includes(ask.do)) return false;
  if (ask.text === undefined) return ask.do !== "answer";
  return TAKES_TEXT.includes(ask.do) && typeof ask.text === "string" && ask.text.trim() !== "" && ask.text.length <= MAX_WORK_TEXT;
}

const ok = (body) => [body, 200];
const refused = (message) => [{ error: "refused", message }, 409];
const forbidden = () => [{ error: "forbidden" }, 403];
const NOT_ON = "Bots on Tex aren't on for you yet.";

/**
 * One ask, after `runAct` checked the session reads. `asker(card)` answers who is asking, as `ownerConnection` does
 * ("owner", "bot", "unread" or "other"); `busy` is what a caller is told when that could not be read.
 */
export async function texSideAct(ask, store, session, env, { asker, busy, readNote, findCard }) {
  if (ask.op !== "work" && !hasScope(session, SCOPE_WRITE)) return forbidden();
  if (ask.op === "move" ? ask.to === "tex" && !flagOn(session, "bots.on-tex") : !flagOn(session, "bots.work-list")) return refused(NOT_ON);
  const found = await ownBotCard(store, session, ask.bot, { ...(readNote ? { readNote } : {}), ...(findCard ? { findCard } : {}) });
  if (found.why === "unread") return refused(busy);
  if (found.card === undefined) return refused("No bot of yours by that name is here.");
  const { card } = found;
  log({ op: ask.op, workspaceId: session.workspaceId, bot: ask.bot, ...(ask.to ? { to: ask.to } : {}), ...(ask.id ? { thread: ask.id, do: ask.do } : {}) });
  if (ask.op !== "work") {
    const who = await asker(card);
    if (who === "unread") return refused(busy);
    if (who === "bot") return refused("This connection is signed in as a bot, and only the owner's own connection can do that.");
    if (who !== "owner") return refused("Only the owner's own connection can do that.");
  }
  return ask.op === "move" ? move(ask.to, store, session, card) : work(ask, session, env, card);
}

/** The card's `system:` line, written like any card line: checked against the version read, tried once more on a clash. */
async function move(to, store, session, card) {
  const before = engineLinesOf(card.props, "bot");
  const answer = (changed, lines) => ok({ ok: true, changed, system: lines.system, choice: lines.choice, onlyMine: lines.onlyMine, problems: lines.problems });
  if (before.system === to) return answer(false, before);
  if (to === "tex" && !botRunner.runsOnCloudflare(card.props) && before.choice === null) {
    return refused("Tex can only run a bot Context runs, in our cloud or on your computer. Change where it runs, then move it.");
  }
  const privacy = await loadPrivacyState(store);
  if (privacy.error) return refused("The bot's card couldn't be changed just now. Try again.");
  const wrote = await change(store, session.scope, privacy.rules, privacy.overrides, card.path, [["system", to]]);
  if (wrote.error) return refused("The bot's card couldn't be changed just now. Try again.");
  return answer(true, engineLinesOf({ ...card.props, system: to }, "bot"));
}

const WHYS = {
  "no such thread": "No thread by that id is on this bot's list.",
  "not possible now": "That can't be done to this thread as it is now. Read the list, then try again.",
  busy: "The bot's work list is busy. Try again in a few seconds.",
};
const UNREACHABLE = "The bot's work list couldn't be reached. Try again in a minute.";

/** One ask of the list Tex keeps, over the gateway's own binding: ids and the person's words, never a token. */
async function work(ask, session, env, card) {
  if (engineLinesOf(card.props, "bot").system !== "tex") return refused("This bot doesn't run on Tex, so it has no work list there. Its page shows its helpers.");
  if (card.botId === null || typeof env?.TEXTING?.botWork !== "function") return refused(UNREACHABLE);
  const asked = {
    op: ask.op === "work" ? "list" : ask.do,
    workspaceId: session.workspaceId,
    botId: card.botId,
    bot: ask.bot,
    owner: card.owner,
    person: session.actorUserId,
    ...(ask.id === undefined ? {} : { id: ask.id }),
    ...(ask.text === undefined ? {} : { text: ask.text.trim() }),
  };
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), WORK_TIMEOUT_MS);
  });
  const answer = await Promise.race([Promise.resolve().then(() => env.TEXTING.botWork(asked)).catch(() => null), late]);
  clearTimeout(timer);
  if (answer?.ok === true && answer.list !== undefined) return ok({ ...(ask.op === "work" ? {} : { ok: true }), ...workListOf(answer.list) });
  return refused(BOT_WORK_WHYS.includes(answer?.why) ? WHYS[answer.why] : ask.op === "work" ? UNREACHABLE : `${UNREACHABLE} Read the list first: it may have been done.`);
}

/** Ids only: never the person's words. */
function log(fields) {
  try {
    console.log(JSON.stringify({ event: "bot_run_tex", ...fields }));
  } catch {
    // Logging never breaks the answer.
  }
}
