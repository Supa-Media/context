/**
 * Mail for a bot that runs on Cloudflare goes straight to the bot runner Worker (`projects/bot-runner`, SUPA-208; the
 * 7:30 AM ET Dec 11 design): a workspace object that would tell the control plane to call a bot's webhook hands the
 * item to the runner instead, over its service binding, so no webhook and no new secret is needed. Every other bot is
 * told as before.
 *
 * What goes over: the bot's mail name, its person's handle and name, and the item's kind and note path, never a line
 * of mail. A bot that is running gets the item at once: its orchestrator hands it to a helper. Otherwise the runner
 * batches items for the card's `batch_minutes` (15 when it has none; a person's line or an interrupt skips the wait)
 * and starts one run for them; the run reads the mail itself through Context. A batch that finds no mail starts nothing.
 *
 * A bot whose card says `runs_on: computer` goes to neither: its item is kept by the workspace object and run on a
 * computer its people lend (`machineRun.js`; docs/decisions/app-and-console/computers.md).
 */

import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { unifiedInbox } from "./unified.js";
import { callRunner, runnerBound } from "./runnerClient.js";
import { computersOn, viaComputer } from "./machineRun.js";

const { cardName, cardOwner } = botFolders;
const { runSettings, runsOnCloudflare, runsOnComputer } = botRunner;

const word = (value, max = 300) => (typeof value === "string" ? value.slice(0, max) : undefined);

/** The item the runner keeps: kind and where, no text. */
export function itemOf(message) {
  const item = { type: word(message?.type, 20) ?? "mail" };
  for (const key of ["note", "area", "from", "thread", "topic", "form"]) {
    const value = word(message?.[key]);
    if (value !== undefined && value !== "") item[key] = value;
  }
  // Which open rows a timed wake is for: ids, paths and names, no words (`workspaceStore/wakePlan.js`).
  if (item.type === "work" && message.plan && typeof message.plan === "object") item.plan = message.plan;
  return item;
}

/** A person's line, an interrupt or a comment tag is urgent; a wake, a routine or a form waits for the batch. */
export function urgentOf(message) {
  const from = typeof message?.from === "string" ? message.from : "";
  return message?.type === "interrupt" || (message?.type === "comment" && from.startsWith("@")) || (message?.type === undefined && from.startsWith("@"));
}

/**
 * `null` when this bot is not run here (the caller tells it as before), else the runner's answer shaped as the
 * control plane's: `{ok, status}`. `cardOfMail` is the workspace's bot directory lookup. `computers` is the workspace
 * object's queue for bots on lent computers (`machineRun.js` `botComputers`), absent where there is none.
 */
export function viaRunner(env, workspaceId, message, cardOfMail, slug = null, computers = null) {
  if (typeof message?.bot !== "string") return null;
  const cloud = env?.CONTEXT_BOT_RUNNER === "on" && runnerBound(env);
  const lent = computers !== null && computersOn(env);
  if (!cloud && !lent) return null;
  let card = null;
  try {
    card = cardOfMail(message.bot);
  } catch {
    card = null;
  }
  // A computer's bot is never a Cloudflare bot: it goes to the object's own queue, or is told as before where there is none.
  if (card !== null && runsOnComputer(card.props)) return lent ? viaComputer(computers, message, card) : null;
  if (!cloud) return null;
  if (card?.props?.harness === "antigravity" && card.props.runs_on === "cloudflare" && (card.props.paused==="true" || !runsOnCloudflare(card.props)))
    return Promise.resolve({ok:false,status:0});
  if (card === null || !runsOnCloudflare(card.props)) return null;
  const owner = cardOwner(card);
  if (owner === "") return null;
  const unified = unifiedInbox(env, slug);
  // A person's line held by its wake bounds (SUPA-267 rule 6, `workspaceStore/mailUrgency.js` `humanWake`) starts no
  // run of its own: it joins the run going, or one due within a minute.
  const held = unified && message.hold === "coalesced";
  const urgent = !held && (urgentOf(message) || (unified && (message.urgent === true || message.type === "routine")));
  const item = itemOf(message);
  if (unified) {
    item.unified = "1";
    if (urgent) item.urgency = "urgent";
    // A person's waking line: the one run the gate lets past the daily cap, within its daily bound (rule 6).
    if (urgent && message.human === true) item.human = "1";
    if (word(message.version)) item.version = word(message.version);
  }
  // A timed wake for work it already has (`workspaceStore/workWake.js`) has nothing to gather, so it waits a minute at most.
  // SUPA-325: a coordinator is always free to answer, so an ask, or an answer it waits for, starts its run now. Only the
  // start is sooner: the item ranks as any mail does, and the daily limit applies.
  const soon = unified && !urgent && !held && message.awaited === true && card.props.coordinator === "on";
  return callRunner(env, "/deliver", {
    workspaceId,
    bot: message.bot,
    owner,
    botName: cardName(card) || message.bot,
    item,
    urgent,
    ...(soon ? { soon } : {}),
    batchMinutes: held || message.type === "work" ? 1 : runSettings(card.props).batchMinutes,
  }).then((answer) => ({ ok: answer?.ok === true, status: answer?.ok === true ? 200 : 0 }));
}
