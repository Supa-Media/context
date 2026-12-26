import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { cardOnTex } from "../botRunner/onTex.js";
import { callRunner, runnerBound } from "../botRunner/runnerClient.js";
import { giveToTex } from "../botRunner/texBots.js";
import { unifiedInbox } from "../botRunner/unified.js";
import { callComputers, computersOn } from "../botRunner/machineRun.js";
import { botCards } from "../tools/notes/botCards.js";

const { cardMailName, cardName, cardOwner, findBotCard, mailNameTaken } = botFolders;
const { runsOnCloudflare, runsOnComputer, runSettings } = botRunner;

/** Deliver a committed resume via the runner's versioned refresh signal. */
export async function deliverResume({ store, session, resume, env = store?.env, computers = callComputers }) {
  const workspaceId = session?.workspaceId;
  if (!workspaceId || store?.actor?.workspaceId !== workspaceId ||
      ![resume?.owner, resume?.key, resume?.project, resume?.step].every((value) => typeof value === "string" && value.trim())) {
    throw new Error("Invalid resume scope");
  }
  const cloud = unifiedInbox(env, session.workspaceSlug) && runnerBound(env);
  if (!cloud && !computersOn(env)) {
    throw new Error("Resume delivery is unavailable");
  }
  const cards = await botCards(store, { name: resume.owner });
  const card = findBotCard(cards, resume.owner)?.card;
  const onComputer = Boolean(card) && computersOn(env) && runsOnComputer(card.props);
  const onTex = Boolean(card) && cloud && cardOnTex(card);
  if (!card || !(onTex || onComputer || (cloud && runsOnCloudflare(card.props))) || !cardOwner(card) || mailNameTaken(cards, card)) {
    throw new Error("Resume owner has no managed inbox");
  }
  const bot = cardMailName(card);

  const key = JSON.stringify([workspaceId, resume.project, resume.step, resume.key]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  const version = "project-resume-" + Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");

  if (onTex) {
    const { answer: said } = await giveToTex({ workspaceId, bot, owner: cardOwner(card), botName: cardName(card) || bot, message: { type: "wake", urgent: true } }, env);
    if (said === "taken") return { ok: true, bot, version };
    if (said !== "today" || !(onComputer || runsOnCloudflare(card.props))) throw new Error("Resume delivery was not confirmed");
  }
  if (onComputer) {
    // A bot on a lent computer is woken through its workspace object; the run reads the work through Context.
    const woken = await computers(env, workspaceId, { action: "wake", bot, owner: cardOwner(card) });
    if (woken?.ok !== true) throw new Error("Resume delivery was not confirmed");
    return { ok: true, bot, version };
  }
  // The lifecycle supplies the work through Context. The wake carries only
  // its version so the runner can deduplicate lost acknowledgements.
  const answer = await callRunner(env, "/deliver", {
    workspaceId,
    bot,
    owner: cardOwner(card),
    botName: cardName(card) || bot,
    batchMinutes: runSettings(card.props).batchMinutes,
    urgent: true,
    item: { type: "wake", unified: "1", urgency: "urgent", version },
  });
  if (answer?.ok !== true || answer.status !== 200) throw new Error("Resume delivery was not confirmed");
  return { ok: true, bot, version };
}
