/**
 * The asks an app keeps on its own notes, in the one list everybody's asks are in (SUPA-542,
 * `docs/decisions/app-and-console/gateway-app-folders.md`). `bindings/asks.js` lists the apps that have any. Mail, Needs
 * you and a bot's queue show, count and close them like any other ask, and name no app.
 *
 * An app registers `{id, threads}`: `threads` is `{<key>: ask}`, by the thread its rows are kept under in
 * `ws_obligations` and `ws_bot_asks`. A key ending in `:` stands for every thread that begins with it. Two apps with one
 * key are refused. No rule and no age closes such an ask. The rest is optional:
 *  - `kept`: only a save of the note moves it on. Nobody closes it, and a bot's row of it outlives the queue's limits.
 *    Only on a key ending in `:`;
 *  - `accepts`: closing it accepts what is there, so whoever it waits on is also who asked;
 *  - `says({db, props, app}, row)`: what the row can't say itself, or null. Asked only for a reader who may open the note;
 *    `props()` reads its front matter, and `app()` is what the app keeps running in this object (`objectApps.js`), or null. `{ask, request, expects, answer: {by, said}}`, each optional: `ask` is the line
 *    whoever asked wrote, shown after the note's title, `request` stands in for it in the inbox alone, `answer` who
 *    answered and in what words;
 *  - `queued(db, bot, noteId, thread)`: whether the bot already has this in its own queue, so it isn't asked twice.
 *
 * `db` is the database as an app is handed it (`objectDb.js`).
 */

/** A key that may stand in a query: words, then a colon where it stands for all that begin with it. */
const KEY = /^[a-z]+:?$/;

export function objectAsks(apps) {
  const byKey = new Map();
  for (const { id, threads } of apps) {
    for (const [key, ask] of Object.entries(threads)) {
      if (!KEY.test(key) || (ask.kept === true && !key.endsWith(":"))) throw new TypeError(`${id} can't keep asks under ${key}`);
      if (byKey.has(key)) throw new TypeError(`Two asks kept under ${key}`);
      byKey.set(key, { ...ask, app: id });
    }
  }
  const kept = [...byKey].filter(([, ask]) => ask.kept === true).map(([key]) => key);

  /** The app's ask a thread is, or null for anybody else's. */
  function of(thread) {
    if (typeof thread !== "string") return null;
    const end = thread.indexOf(":");
    return byKey.get(end < 0 ? thread : thread.slice(0, end + 1)) ?? null;
  }
  /** Whether a bot's queue row (`ws_bot_asks`) is one only a save moves on. */
  const isKept = (row) => row?.kind === "doc" && of(row.thread_key)?.kept === true;

  return Object.freeze({
    of,
    isKept,
    /** The same, over the columns of `ws_bot_asks`. */
    keptWhere: kept.length === 0 ? "0" : `kind = 'doc' AND ${kept.length === 1 ? "" : "("}${kept.map((key) => `thread_key LIKE '${key}%'`).join(" OR ")}${kept.length === 1 ? "" : ")"}`,
  });
}
