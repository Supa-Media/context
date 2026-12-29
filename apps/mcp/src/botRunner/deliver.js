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
 * A bot whose card says `system: tex` is offered to Tex first (`texFirst`, SUPA-367), and its messages wait together
 * in the workspace's own object (`workspaceStore/texBatch.js`).
 *
 * A bot whose card says `runs_on: computer` goes to neither: its item is kept by the workspace object and run on a
 * computer its people lend (`machineRun.js`; docs/decisions/app-and-console/computers.md).
 */

import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { backupCardOf, cardOnTex } from "./onTex.js";
import { unifiedInbox } from "./unified.js";
import { callRunner, runnerBound } from "./runnerClient.js";
import { computersOn, viaComputer } from "./machineRun.js";

const { cardName, cardOwner } = botFolders;
const { runSettings, runsOnCloudflare, runsOnComputer } = botRunner;

const word = (value, max = 300) => (typeof value === "string" ? value.slice(0, max) : undefined);

/** The item the runner keeps: kind and where, no text. */
export function itemOf(message, { keepOrigin = false } = {}) {
  const item = { type: word(message?.type, 20) ?? "mail" };
  for (const key of ["note", "area", "from", "thread", "topic", "form"]) {
    const value = word(message?.[key]);
    if (value !== undefined && value !== "") item[key] = value;
  }
  // Only the private Tex batch retains this identifier. Never expose it to a model or another runner.
  if (keepOrigin && message.mailProof) item.mailProof = message.mailProof;
  if (keepOrigin && message.mailOriginId) item.mailOriginId = message.mailOriginId;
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

/** The minutes a message waits for others, or 0 for one that goes now: the box's own rules (`deliver.js` `viaRunner`). */
export function waitOf(message, card) {
  // A person's line held by its wake bounds starts no run of its own: it joins the one going, or one within a minute.
  if (message?.hold === "coalesced") return 1;
  if (urgentOf(message) || message?.urgent === true || message?.type === "routine" || message?.type === "work") return 0;
  if (message?.awaited === true && card?.props?.coordinator === "on") return 0;
  return runSettings(card?.props).batchMinutes;
}

/** The most of a line Tex is handed; the whole of it is in the bot's own mail. */
const MAX_LINE = 4000;
/** Opening the bot's person's session, their card and Tex's answer, together. */
const GATE_TIMEOUT_MS = 60_000;
const NOT_TAKEN = Object.freeze({ ok: false, status: 0 });
const TAKEN = Object.freeze({ ok: true, status: 200 });

/** The most messages named beside the one handed over, and the most they may take; the rest are in the bot's own mail. */
const MAX_OTHERS = 20;
const MAX_OTHERS_BYTES = 12 * 1024;

/** The message as Tex takes it: the runner's item, whether it is urgent, and the line when `message` still has it. */
export function messageOf(message) {
  const text = typeof message?.text === "string" && message.text.trim() !== "" ? { text: message.text.slice(0, MAX_LINE) } : {};
  const others = othersOf(message?.others);
  return { ...itemOf(message), urgent: urgentOf(message) || message?.urgent === true, ...text, ...(others.length > 0 ? { others } : {}) };
}

/** The messages that waited with this one, each as an item with no plan and no words. */
function othersOf(messages) {
  const others = [];
  let size = 0;
  for (const each of Array.isArray(messages) ? messages.slice(0, MAX_OTHERS) : []) {
    const { plan: _plan, ...item } = itemOf(each);
    size += JSON.stringify(item).length;
    if (size > MAX_OTHERS_BYTES) break;
    others.push(item);
  }
  return others;
}

/** Nothing waits together: a store with no batches, and a message that makes up for a lost run. */
const NO_BATCH = Object.freeze({ joined: () => false, opened: () => false, waiting: () => ({ botId: null, upTo: 0, messages: [] }), settled() {}, answered() {} });

/**
 * The workspace object's one bot call with Tex's bots taken out first: `today(message)` for every other bot, and for a
 * Tex bot whose person has the flag off. `clear` leaves a message only the words its bot may read (`hookClearance.js`).
 * Answers what `today` does: null, or a promise of `{ok, status}`. A call that did not come back is not taken, never
 * today's path: Tex may have it, and two systems must not answer one message. An object with no way to the gate can't
 * tell whether the flag is off, and the box starts nothing for a Tex bot while it is on, so that is said in the log and
 * not taken either.
 *
 * `batch()` holds the messages that wait to go together (`workspaceStore/texBatch.js`). One that can wait joins the wait
 * its bot has open, or is offered with `wait`, which Tex's side answers when nothing is going. Any other goes now, and
 * takes the waiting ones along; `{bot, batch: true}` is the end of a wait, with only those to hand over.
 *
 * `box(message, card)` hands one message to the runner's box for a bot whose computer is away (`cloudBackup.js`), with the
 * card as that box reads it. Tex goes on being who answers for the bot, so its open work is still looked at.
 */
export function texFirst({ gate, workspaceId, cardOfMail, clear, sent = () => {}, batch = () => null, box = () => null }, today) {
  // `again` names a run Tex lost (`workspaceStore/texGiven.js`), which this message makes up for: Tex's side alone reads it.
  return (given) => {
    const { again, batch: ended, mailProof: proof, ...rest } = given;
    const message = again === undefined && ended === undefined ? given : rest;
    let card = null;
    try {
      card = typeof message?.bot === "string" ? cardOfMail(message.bot) : null;
    } catch {
      card = null;
    }
    const id = workspaceId();
    const owner = card === null ? "" : cardOwner(card);
    if (id === null || owner === "" || !cardOnTex(card)) return ended === true ? NOT_TAKEN : today(message);
    if (typeof gate?.fetch !== "function") {
      console.log(JSON.stringify({ event: "tex_bot_gate_missing", workspaceId: id, bot: message.bot }));
      return Promise.resolve(NOT_TAKEN);
    }
    const held = (again === undefined ? batch() : null) ?? NO_BATCH;
    const waits = held !== NO_BATCH && ended !== true && waitOf(message, card) > 0;
    if (waits && held.joined(card, message)) return Promise.resolve(TAKEN);
    const taking = waits ? { botId: null, upTo: 0, messages: [] } : held.waiting(card);
    const all = [...(ended === true ? [] : [message]), ...taking.messages];
    if (all.length === 0) return Promise.resolve(NOT_TAKEN);
    // clearForHook can remove words for a note only the grant reads. Carry
    // the opaque locator separately, never in the webhook or the model's words.
    // threadSources rechecks the grant against the note on every access.
    const mailOriginId = all[0].mailOriginId;
    const mailProof = all.length === 1 && !all[0].others?.length ? (all[0].mailProof ?? proof) : null;
    const [first, ...others] = all.map((each) => clear(each));
    const said = { ...messageOf({ ...first, ...(others.length > 0 ? { others } : {}) }), urgent: ended !== true && message.hold !== "coalesced" && messageOf(message).urgent };
    const backup = backupCardOf(card);
    const body = JSON.stringify({ workspaceId: id, bot: message.bot, owner, botName: cardName(card) || message.bot, message: said, ...(mailProof ? { mailProof } : {}), ...(mailOriginId ? { mailOriginId } : {}), ...(again === undefined ? {} : { again }), ...(waits ? { wait: true } : {}), ...(said.urgent && message.human === true ? { human: true } : {}), ...(backup === null ? {} : { backup: true }) });
    const answer = Promise.resolve()
      .then(() => gate.fetch("https://tex-bots/message", { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(GATE_TIMEOUT_MS) }))
      .then((response) => response.json())
      .catch(() => null)
      .then(async (reply) => {
        if (reply?.answer === "today") {
          held.answered(card, false);
          held.settled(taking, true);
          const answers = all.map((each) => today(each) ?? null);
          return ended === true ? TAKEN : answers[0];
        }
        if (reply?.answer === "cloudflare" && backup !== null) {
          const each = [...all, ...(message.others ?? []).map((one) => ({ ...one, bot: message.bot }))];
          const went = await Promise.all(each.map(async (one) => (await Promise.resolve(box(one, backup)).catch(() => null))?.ok === true));
          const gone = went.every(Boolean);
          held.settled(taking, gone);
          return gone ? TAKEN : NOT_TAKEN;
        }
        if (waits && reply?.answer === "wait") {
          held.answered(card, true);
          return held.opened(card, message) ? TAKEN : NOT_TAKEN;
        }
        // Over the day's limit, or its computer is away: it waits with the others for the day to end, a raise or the computer.
        if (reply?.answer === "held" && batch()?.heldUntil(card, [...(ended === true ? [] : [message]), ...(message.others ?? []).map((each) => ({ ...each, bot: message.bot }))], taking, reply.until, reply.computerFor)) return TAKEN;
        const taken = reply?.answer === "taken";
        if (taken) held.answered(card, true);
        held.settled(taking, taken);
        return taken ? TAKEN : NOT_TAKEN;
      });
    sent(message, answer);
    return answer;
  };
}
