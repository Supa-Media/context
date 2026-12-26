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

/**
 * Each problem the runner names: the mail's subject, and in the bot's voice what happened, then what is needed of the
 * person, or that nothing is.
 */
export const ALERT_WHYS = {
  "no sign-in": {
    topic: "I can't run: no model sign-in",
    text: "I can't run, because I have no model sign-in. What I need from you: open my panel on the Bots page and connect one under Billing. Then mail me and I'll start.",
  },
  "no access": {
    topic: "I can't run: Context can't sign me in",
    text: "I can't run, because Context couldn't sign me in. What I need from you: check that you can still edit this workspace and that my card names you as my person, then mail me and I'll try again.",
  },
  "cut off": {
    topic: "I lost my Context sign-in mid-run",
    text: "I lost my sign-in to Context partway through a run, and trying again for half an hour didn't bring it back, so mail sent to me since then is unread. You don't need to do anything yet: my next run signs in again. If I'm still quiet in two hours, mail me here.",
  },
  failing: {
    topic: "My last runs failed",
    text: "my last few runs failed, so work you gave me may not be done. What I need from you: open my panel on the Bots page to see the error, and if it is about my sign-in, reconnect it under Billing.",
  },
  stuck: {
    topic: "I have mail waiting and haven't started",
    text: "I have mail waiting and haven't been able to start on it for a while. You don't need to do anything: Context keeps trying to start me. If it's urgent, mail me here and it tries again right away.",
  },
};

const KEYS = new Set(["workspaceId", "bot", "owner", "botName", "why", "words"]);

/** Whether `body` is a well-formed alert: known keys only and a problem the gateway has words for. */
export function alertShaped(body) {
  if (Object.keys(body).some((key) => !KEYS.has(key))) return false;
  if (typeof body.words !== "undefined" && (typeof body.words !== "string" || body.words.length > 300)) return false;
  return typeof body.why === "string" && Object.hasOwn(ALERT_WHYS, body.why);
}

/** Mails the bot's person as the bot, then ends the grant `gate.js` minted for it (`mine`), and no running run's. */
export async function sendAlert(body, { store, session, card }, { controlPlane, callTool, bind, mine, owner, log }) {
  const { topic, text } = ALERT_WHYS[body.why];
  const bound = await bind(store, { bot: body.bot, name: card.name }).catch(() => ({ error: "unbound" }));
  const refused = bound.ok === true ? await noticeToPerson({ store, session, callTool }, card, owner, { text, topic }) : "not bound";
  const mailed = refused === null;
  await controlPlane.botRunEnd(body.workspaceId, mine).catch(() => null);
  log({ event: "alert", workspaceId: body.workspaceId, bot: body.bot, why: body.why, mailed, ...(mailed ? {} : { refused }) });
  return mailed ? { ok: true } : { skip: "not mailed" };
}
