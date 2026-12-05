/**
 * Who a line of `activity.md` names: a person's own hand, or an AI client
 * acting for them. Split out of `activity.cjs`, which re-exports all three.
 */

/**
 * The name the app's own console is registered under (`CONSOLE_CLIENT_NAME`
 * in `apps/convex/functions/agentGrant.ts`). The gateway refuses it to anyone
 * else at registration (`FIRST_PARTY_NAMES` in `oauth/registration.js`).
 */
const CONSOLE_CLIENT_NAME = "Context (this app)";

/**
 * The texting assistant's client was "Texts (iMessage)" until it took Tex's
 * name (owner, 2026-10-14; `TEXTS_CLIENT_NAME` in `textLinks.ts`). Lines from
 * before then are read as Tex, so its work is one name in the feed.
 */
const TEXTS_CLIENT_NAME = "Tex";
const LEGACY_TEXTS_CLIENT_NAME = "Texts (iMessage)";

/**
 * The AI client a change came through, or null when it was a person's own hand.
 *
 * The console reads and writes through the gateway with a grant of its own, so
 * a change made in the app arrives naming "Context (this app)" as its client.
 * It is still the person at their keyboard (the owner, 2026-10-12): "@seyi
 * revised README", never "@seyi's Context (this app) revised README". Applied
 * in `activity.cjs` where an entry is built, read back and merged, so lines written
 * before this rule read the same way and merge with the person's own.
 */
function clientOf(via) {
  if (typeof via !== "string" || via === "") return null;
  if (via === CONSOLE_CLIENT_NAME) return null;
  return via === LEGACY_TEXTS_CLIENT_NAME ? TEXTS_CLIENT_NAME : via;
}

/**
 * The bot a line names: its short name on one line, or null for a line with none (every line before bots were
 * named).
 *
 * Flattened the way `normalizeSummary` flattens a note's summary, and for the same reason: a bot's name is its
 * card's `holder:`, which is note content, and the front matter reader understands `\n` inside a quoted value. The
 * name is drawn straight into `- **HH:MM** <who> revised …`, next to the machine copy of the entry, so a name over
 * two lines would put whatever the card's writer chose into the file as a line of its own. Every other place a
 * display name reaches a line already does this: `appName` for a mail line, `sanitizeAuthor` for a comment,
 * `normalizeClientName` where a stranger's client name arrives. Applied on the way in and on the way out
 * (`botField`), so a file written before this reads back as one line too.
 */
function botOf(bot) {
  if (typeof bot !== "string") return null;
  const name = bot
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, " ")
    .replace(/[<>`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
    .trim();
  return name === "" ? null : name;
}

/**
 * Who a line is about: the bot by its own name, else the person whose
 * connection it was.
 *
 * Never the app it came through (Seyi, 2026-12-03: writing shows the bot's own
 * name and picture, never "Claude" or "Cursor"), which replaces the possessive
 * "@sayo's Claude" the meeting asked for. The app is still kept in the line's
 * machine copy (`via`), so lines merge and the audit trail knows it; it is only
 * not what a person reads. Tex is a bot of its own, so it keeps its name.
 */
function actorLabel(entry) {
  // A login bound as a bot signs as the bot, by its own name: "Billy revised billy", never "@shyoh's Cursor" (Seyi,
  // 2026-12-03: "bots aren't commenting as their identity and instead commenting as their models").
  const bot = botOf(entry.bot);
  if (bot) return bot;
  const by = entry.by || null;
  const via = clientOf(entry.via);
  // Tex is a bot of its own, whoever texted it: its own name, never "@seyi's Tex".
  if (via === TEXTS_CLIENT_NAME) return via;
  if (by) return by;
  if (via) return "An agent";
  return "Someone";
}

/** `{ bot }` for an entry whose line names a bot, else nothing: the field is absent on every line from before bots were named. */
function botField(bot) {
  const name = botOf(bot);
  return name ? { bot: name } : {};
}

module.exports = { CONSOLE_CLIENT_NAME, actorLabel, botField, botOf, clientOf };
