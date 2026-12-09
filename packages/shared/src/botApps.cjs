/**
 * The apps a bot runs in, and how each is best set up to reach Context (Dev, 2026-11-27: "there should be a preference
 * per bot, like grokbot we know has webhooks so thats the most reliable, but for things like muse, instinct etc it
 * might be a little tough, so we should store skills or guides in the connect_bot action?").
 *
 * Each app names the way it reaches Context by default (a card's `reach:` wins where it says one) and a short guide
 * `setup_bot` hands the bot for that way (`botRelay.cjs` `setupAnswer`). A webhook app's guide is the relay routine
 * (`botRelay.cjs` `relayStep`); a check-in app's is `checkInSteps` below. An app not listed here is set up either
 * way, by its card.
 */

/**
 * Every app a card's `bot:` may name, in the order they are offered. `relay: false` is an app whose webhook address
 * lands in the bot's own one chat (Poke's API), so it needs no relay routine and no 15-minute job; `address` and `key`
 * are where its webhook is and the key its person makes for it, said in its setup (Poke, 2026-11-28: test_webhook
 * answered 401 because Context's signing key is not Poke's API key). `picture` is how it gets its own picture as a
 * file for its logo: Grok's lands in a shared folder, so Grok takes a lock (`botRelay.cjs` `pictureStep`).
 */
const BOT_APPS = Object.freeze({
  grok: Object.freeze({ label: "Grok bot", reach: "webhook", relay: true, picture: "grok", why: "Grok runs a webhook routine reliably, so Context wakes it the moment mail or a routine comes in." }),
  poke: Object.freeze({
    label: "Poke",
    reach: "webhook",
    relay: false,
    picture: "ask",
    connect: "In Poke, add it at poke.com/integrations/new with Name Context and MCP Server URL",
    address: "https://poke.com/api/v1/inbound/api-message",
    key: "Ask me to make a Poke API key in Poke's Kitchen (poke.com/kitchen, API Keys, Add API Key), then to open your bot page in Context and save your webhook there myself: address https://poke.com/api/v1/inbound/api-message, header Authorization: Bearer <that key>. Never ask me for the key in this chat, and never save it yourself: Poke checks that header, not Context's signing key, so without it every call answers 401.",
    keyGuide: "its person makes a Poke API key in Poke's Kitchen (poke.com/kitchen, API Keys, Add API Key; an old pk_ key from Settings, Advanced does not work at this address) and saves the webhook on the bot page in Context: address https://poke.com/api/v1/inbound/api-message, header Authorization: Bearer <that key>. The key never goes in a chat, and Poke checks it, not Context's signing key, so without it every call answers 401.",
    why: "Poke takes messages at its own API address and they land in its one chat, so Context wakes it there the moment mail or a routine comes in, with no routine and no timer to keep.",
  }),
  muse: Object.freeze({ label: "Muse", reach: "mail", relay: true, picture: "ask", why: "Muse checks in every 15 minutes: a webhook is hard to keep running there." }),
  instinct: Object.freeze({ label: "Instinct", reach: "mail", relay: true, picture: "ask", why: "Instinct checks in every 15 minutes: a webhook is hard to keep running there." }),
  hermes: Object.freeze({ label: "Hermes bot", reach: "mail", relay: true, picture: "ask", why: "Hermes checks in on its own schedule: it runs routines and long jobs, so it reads its mail when one runs." }),
  claude: Object.freeze({ label: "Claude Project", reach: "mail", relay: true, picture: "ask", why: "A Claude Project checks in from a scheduled task in its pinned thread: Claude has no webhook to wake it." }),
  antigravity: Object.freeze({ label: "Antigravity thread", reach: "mail", relay: true, picture: "ask", why: "An Antigravity thread checks in on a schedule: it has no webhook to wake it." }),
});

/**
 * The app a card's `bot:` names: its key ("claude") or its label ("Claude Project"), in any case. Any other words
 * are a type of the card's own (Dev2, 2026-12-04: "in general just allow an open type"), shown as written.
 */
function appKey(kind) {
  const word = typeof kind === "string" ? kind.trim().toLowerCase() : "";
  if (Object.prototype.hasOwnProperty.call(BOT_APPS, word)) return word;
  return Object.keys(BOT_APPS).find((key) => BOT_APPS[key].label.toLowerCase() === word) ?? null;
}

/** The app a card's `bot:` word names, or null for one not listed. */
function appOf(kind) {
  const key = appKey(kind);
  return key === null ? null : BOT_APPS[key];
}

/** How a bot reaches Context: its card's `reach:` when it says one, else its app's way, else checking in. */
function reachOf(reach, kind) {
  const said = typeof reach === "string" ? reach.trim().toLowerCase() : "";
  if (said === "webhook" || said === "mail") return said;
  return appOf(kind)?.reach ?? "mail";
}

/** Whether a webhook bot needs the relay routine and its 15-minute job: false only for an app whose webhook is its chat. */
function relays(kind) {
  return appOf(kind)?.relay !== false;
}

const quoted = (value) => JSON.stringify(String(value));

/**
 * The check-in guide, as steps for `setup_bot`'s answer: a job every 15 minutes that only asks whether anything is
 * new (`orient { for, check: true }`), and opens only what that lists.
 */
function checkInSteps({ holder, kind, workspace }) {
  const app = appOf(kind)?.label ?? "your app";
  const ctx = typeof workspace === "string" && workspace.trim() !== "" ? `context: ${quoted(workspace.trim())}, ` : "";
  const check = `orient { ${ctx}for: ${quoted(holder)}, check: true }`;
  return [
    `Make a job in ${app} that runs every 15 minutes on a schedule that keeps going after this chat ends, and whose only call is ${check}. Most runs answer "Nothing new", so the job costs almost nothing; your first check of a session answers with the full orient.`,
    "When a check lists something, open only what it lists: fetch the note it names, or orient { area } for its whole area, then answer in the same note.",
    `If ${app} can't run a job on a schedule, tell your person: they can switch you to a webhook on your bot page.`,
  ];
}

module.exports = { BOT_APPS, appKey, appOf, reachOf, relays, checkInSteps };
