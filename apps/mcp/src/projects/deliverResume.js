import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { cardOnTex } from "../botRunner/onTex.js";
import { callRunner, runnerBound } from "../botRunner/runnerClient.js";
import { giveToTex } from "../botRunner/texBots.js";
import { unifiedInbox } from "../botRunner/unified.js";
import { botCards } from "../tools/notes/botCards.js";

const { cardMailName, cardName, cardOwner, findBotCard, mailNameTaken } = botFolders;
const { runsOnCloudflare, runSettings } = botRunner;

/** Deliver a committed resume via the runner's versioned refresh signal. */
export async function deliverResume({ store, session, resume, env = store?.env }) {
  const workspaceId = session?.workspaceId;
  if (!workspaceId || store?.actor?.workspaceId !== workspaceId ||
      ![resume?.owner, resume?.key, resume?.project, resume?.step].every((value) => typeof value === "string" && value.trim())) {
    throw new Error("Invalid resume scope");
  }
  if (!unifiedInbox(env, session.workspaceSlug) || !runnerBound(env)) {
    throw new Error("Resume delivery is unavailable");
  }
  const cards = await botCards(store, { name: resume.owner });
  const card = findBotCard(cards, resume.owner)?.card;
  const onTex = Boolean(card) && cardOnTex(card);
  if (!card || !(onTex || runsOnCloudflare(card.props)) || !cardOwner(card) || mailNameTaken(cards, card)) {
    throw new Error("Resume owner has no managed inbox");
  }
  const bot = cardMailName(card);
  const key = JSON.stringify([workspaceId, resume.project, resume.step, resume.key]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  const version = "project-resume-" + Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");

  if (onTex) {
    const said = await giveToTex({ workspaceId, bot, owner: cardOwner(card), botName: cardName(card) || bot, message: { type: "wake", urgent: true } }, env);
    if (said === "taken") return { ok: true, bot, version };
    if (said !== "today" || !runsOnCloudflare(card.props)) throw new Error("Resume delivery was not confirmed");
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
