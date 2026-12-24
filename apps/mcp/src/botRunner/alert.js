/**
 * `POST /runner/alert` `{workspaceId, bot, owner, botName, why, words}` → `{ok}` or `{skip}` (`projects/bot-runner`,
 * SUPA-208 health): a Cloudflare bot whose health turned bad tells its person, in their own mail with it, as `mailPause`
 * does at the daily limit. The runner keeps the once-a-day-per-problem bookkeeping (`infra/bot-runner/src/health.js`);
 * `gate.js` mints the grant and checks the card is the person's own (`openForBot`) before this runs, and the grant ends
 * here when the mail is sent or not.
 *
 * The mail's words are the gateway's own sentence for `why`, never text from the runner: an alert can only say one of
 * these few things, to the bot's own person, in the bot's own mail.
 */

import { noticeToPerson } from "./notices.js";

/** Each problem the runner names: the mail's subject and its one plain sentence, in the bot's voice. */
export const ALERT_WHYS = {
  "no sign-in": {
    topic: "I can't run: no model sign-in",
    text: "I can't run: I have no model sign-in for my billing. Open my panel on the Bots page and connect one under Billing, and I'll pick up my mail on the next run.",
  },
  "no access": {
    topic: "I can't run: Context can't sign me in",
    text: "I can't run: Context couldn't sign me in. Open my panel on the Bots page and check that you can still edit this workspace and that my card is yours.",
  },
  failing: {
    topic: "My last runs failed",
    text: "My last few runs failed one after another. Open my panel on the Bots page to see the last error, and check my model sign-in under Billing.",
  },
  stuck: {
    topic: "My mail is waiting and no run started",
    text: "My mail has waited well past my batch window and no run has started. Open my panel on the Bots page; mailing me again starts a run.",
  },
};

const KEYS = new Set(["workspaceId", "bot", "owner", "botName", "why", "words"]);

/** Whether `body` is a well-formed alert: known keys only and a problem the gateway has words for. */
export function alertShaped(body) {
  if (Object.keys(body).some((key) => !KEYS.has(key))) return false;
  if (typeof body.words !== "undefined" && (typeof body.words !== "string" || body.words.length > 300)) return false;
  return typeof body.why === "string" && Object.hasOwn(ALERT_WHYS, body.why);
}

/** Mails the bot's person as the bot, then ends the grant `gate.js` minted for it. */
export async function sendAlert(body, { store, session, card }, { controlPlane, callTool, bind, where, owner, log }) {
  const { topic, text } = ALERT_WHYS[body.why];
  const bound = await bind(store, { bot: body.bot, name: card.name }).catch(() => ({ error: "unbound" }));
  const refused = bound.ok === true ? await noticeToPerson({ store, session, callTool }, card, owner, { text, topic }) : "not bound";
  const mailed = refused === null;
  await controlPlane.botRunEnd(body.workspaceId, where).catch(() => null);
  log({ event: "alert", workspaceId: body.workspaceId, bot: body.bot, why: body.why, mailed, ...(mailed ? {} : { refused }) });
  return mailed ? { ok: true } : { skip: "not mailed" };
}
