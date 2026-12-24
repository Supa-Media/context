/**
 * WHICH BOT A CONNECTION IS, in this workspace (Dev, 2026-11-26: "bind the bot's connector login to its bot card, so
 * anything that login writes shows as Grok Bot ... instead of Cursor"). Kept in the workspace's own object beside the
 * bot's card and mail, one row per connection and bot: the bot's mail name and its card's name. Never in the control
 * plane, which keeps sign-in and little else (Dev, 2026-11-26).
 *
 * One connection may be several bots (2026-11-26, Grok Bot: "Every bot shares the same Context connection, so whichever
 * bot binds last takes over the name for all of them"): an app such as Grok gives all its bots one connector, so
 * binding adds a bot to the connection rather than replacing the one it was, and each line says which of its bots
 * speaks (`mail/boundBot.js` `botFor`). The first table kept one row per connection; its rows are carried over.
 *
 * The gateway binds a connection here only for its own session (`tools/notes/botBind.js`, an owner's or editor's,
 * once the card is found) and asks which bot a connection is when it signs or reads mail (`mail/boundBot.js`). A grant
 * id is an id, never a credential: a revoked connection's requests never reach here, so its row says nothing, and only
 * takes up room. It goes when the connection ends (`botLogins.js`).
 */

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ws_mail_bots (grant_id TEXT PRIMARY KEY, bot TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ws_mail_bot_logins (grant_id TEXT NOT NULL, bot TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (grant_id, bot))`,
  // The one-bot-per-connection rows, carried once; a later bind of the same bot keeps the newer name.
  `INSERT OR IGNORE INTO ws_mail_bot_logins (grant_id, bot, name, at) SELECT grant_id, bot, name, at FROM ws_mail_bots`,
  `DELETE FROM ws_mail_bots`,
];

/** The most bots bound in one workspace, over all its connections. */
export const MAX_BOUND = 200;
/** The most of a bot's other logins one bind names back. */
export const MAX_LOGINS = 20;

const isGrant = (value) => typeof value === "string" && /^[A-Za-z0-9_:.-]{1,128}$/.test(value);
const isBot = (value) => typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,39}$/.test(value);
const isName = (value) => typeof value === "string" && value.trim() !== "" && value.length <= 64;
const rowsOf = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** The bindings table over a Durable Object's `sql`. `now` is a clock, for the tests. */
export function mailBots(sql, { now = () => Date.now() } = {}) {
  let ready = false;
  const schema = () => {
    if (ready) return;
    for (const statement of SCHEMA) sql.exec(statement);
    ready = true;
  };
  return {
    /**
     * Adds `bot` to what `grantId` is here, or renames it. `{ok: true, logins}` (the other connections bound as `bot`)
     * or `{error}`, with `full: true` when only room is missing. `drop` names bots this same
     * connection stops being in the same step: a card that signed with its folder's name and now has a mail name of
     * its own leaves the old one to the other owner's bot that signs with it (`botBind.js`).
     */
    bind(grantId, { bot, name, drop = [] }) {
      if (!isGrant(grantId) || !isBot(bot) || !isName(name)) return { error: "Name the bot as its card names it." };
      schema();
      const held = rowsOf(sql.exec("SELECT bot FROM ws_mail_bot_logins WHERE grant_id = ? AND bot = ?", grantId, bot)).length > 0;
      if (!held && this.count() >= MAX_BOUND) {
        return { full: true, error: "This workspace already has too many bot logins." };
      }
      sql.exec(
        "INSERT INTO ws_mail_bot_logins (grant_id, bot, name, at) VALUES (?, ?, ?, ?) ON CONFLICT (grant_id, bot) DO UPDATE SET name = excluded.name, at = excluded.at",
        grantId, bot, name.trim(), now(),
      );
      for (const old of Array.isArray(drop) ? drop.slice(0, 4) : []) {
        if (isBot(old) && old !== bot) sql.exec("DELETE FROM ws_mail_bot_logins WHERE grant_id = ? AND bot = ?", grantId, old);
      }
      // The other connections bound as this bot here, newest first: its earlier logins, whose mail joins a bot set up
      // again at a new card takes over (`tools/notes/botBind.js`, `functions/noteMail.ts` `handOverBotJoins`).
      const logins = rowsOf(sql.exec("SELECT grant_id FROM ws_mail_bot_logins WHERE bot = ? AND grant_id != ? ORDER BY at DESC LIMIT ?", bot, grantId, MAX_LOGINS)).map((row) => row.grant_id);
      return { ok: true, logins };
    },

    /**
     * Stops `grantId` being `bots` here, or every bot it is when `bots` is left out (Dev2, 2026-12-16: "you shouldnt
     * be bound as any of those bots, you are not a bot"). `{ok: true, dropped}`, the mail names it stopped being, in
     * the order bound. Only the connection's own session asks (`tools/notes/botUnbind.js`).
     */
    unbind(grantId, { bots } = {}) {
      if (!isGrant(grantId)) return { error: "Name the connection." };
      if (bots !== undefined && (!Array.isArray(bots) || bots.length === 0 || bots.length > MAX_BOUND || !bots.every(isBot))) return { error: "Name the bots by their mail names." };
      schema();
      const held = rowsOf(sql.exec("SELECT bot FROM ws_mail_bot_logins WHERE grant_id = ? ORDER BY at, bot", grantId)).map((row) => row.bot);
      const dropped = bots === undefined ? held : held.filter((bot) => bots.includes(bot));
      for (const bot of dropped) sql.exec("DELETE FROM ws_mail_bot_logins WHERE grant_id = ? AND bot = ?", grantId, bot);
      return { ok: true, dropped };
    },

    /** How many logins are held, over all the connections. */
    count() {
      schema();
      return Number(rowsOf(sql.exec("SELECT COUNT(*) AS n FROM ws_mail_bot_logins"))[0]?.n ?? 0); // full-scan-ok: at most MAX_BOUND (200) rows
    },

    /** The connections that hold a login, each with when it last bound. */
    connections() {
      schema();
      return rowsOf(sql.exec("SELECT grant_id, MAX(at) AS at FROM ws_mail_bot_logins GROUP BY grant_id ORDER BY grant_id")).map((row) => ({ grantId: row.grant_id, at: Number(row.at) })); // full-scan-ok: at most MAX_BOUND (200) rows
    },

    /** Forgets an ended connection's logins, all of them, or none if it has bound again since `boundBy`. */
    release(grantId, boundBy = null) {
      if (!isGrant(grantId)) return;
      schema();
      if (boundBy !== null && rowsOf(sql.exec("SELECT 1 AS n FROM ws_mail_bot_logins WHERE grant_id = ? AND at > ? LIMIT 1", grantId, boundBy)).length > 0) return;
      sql.exec("DELETE FROM ws_mail_bot_logins WHERE grant_id = ?", grantId);
    },

    /** Every bot `grantId` is here, `[{bot, name}]` in the order bound; empty when none. */
    of(grantId) {
      if (!isGrant(grantId)) return [];
      schema();
      return rowsOf(sql.exec("SELECT bot, name FROM ws_mail_bot_logins WHERE grant_id = ? ORDER BY at, bot", grantId)).map((row) => ({ bot: row.bot, name: row.name }));
    },
  };
}
