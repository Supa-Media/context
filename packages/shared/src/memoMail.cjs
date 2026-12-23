"use strict";

/**
 * Read-only mail, a memo (Dev, 2026-11-30: "can you make some threads read only? where only the area owner or the
 * delegate can post, this is important for big threads that should be just memo-like and we dont want people
 * responding"; `docs/decisions/note-mail.md`, "A memo: mail only its area's owner or delegate posts in").
 *
 * A mail note says it is a memo in its own front matter, `read_only: true`, so the flag is plain Markdown and leaves
 * with the note. Who may post is read from the nearest folder above the note whose `about.md` names an owner, a
 * delegate (`helper`, its older name) or, for a bot's own folder, the bot's card `holder`. Everyone else reads it,
 * joins it and gets its news, and is refused one thing: a new mail line. Turning the flag on or off is theirs too.
 *
 * Pure: every door that saves a note (the gateway's `write`, the app's save through the gateway, the control plane's
 * save) asks the same three questions here with its own stored text and its own idea of who is writing.
 */

const { parseMail } = require("./mail.cjs");
const { mailJoinName } = require("./mailJoinName.cjs");

const FLAG = "read_only";
/** Folders looked up from a note for its area, nearest first. */
const MAX_DEPTH = 12;

/** The `key: value` lines of a note's leading front matter, keys lower-cased, quotes taken off. */
function frontMatter(text) {
  const out = {};
  if (typeof text !== "string") return out;
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (lines[0] === undefined || lines[0].trim() !== "---") return out;
  for (let i = 1; i < lines.length && i < 200; i++) {
    const line = lines[i];
    if (line.trim() === "---") return out;
    const match = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (!match) continue;
    const value = match[2].replace(/\s+#.*$/, "").trim();
    const quoted = /^(["'])(.*)\1$/.exec(value);
    out[match[1].toLowerCase()] = quoted ? quoted[2] : value;
  }
  return {};
}

/** Whether a note's text marks its mail read-only. */
function isReadOnly(text) {
  const value = frontMatter(text)[FLAG];
  return typeof value === "string" && ["true", "yes", "on"].includes(value.trim().toLowerCase());
}

const lineKey = (event) => `${event.at}\u0000${event.from}\u0000${event.text}`;

/** The mail lines `next` holds that `stored` does not: what a save would post. Joins are not posts. */
function addedMail(stored, next) {
  const before = new Set(parseMail(stored ?? "").events.filter((event) => event.kind === "mail").map(lineKey));
  return parseMail(next ?? "").events.filter((event) => event.kind === "mail" && !before.has(lineKey(event)));
}

/** The `about.md` notes that may name a note's area, nearest first; a `mail/` folder is never one. */
function areaAboutPaths(path) {
  if (typeof path !== "string") return [];
  const parts = path.split("/").filter(Boolean);
  const out = [];
  for (let end = parts.length - 1; end > 0 && out.length < MAX_DEPTH; end -= 1) {
    const folder = parts.slice(0, end);
    if (folder[folder.length - 1].toLowerCase() === "mail") continue;
    out.push(`${folder.join("/")}/about.md`);
  }
  return out;
}

const word = (value) => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);

/**
 * Who may post in a memo, from one `about.md`'s properties: an area's owner and its delegate, or a bot card's holder.
 * Null when that note names neither, so the folder above is asked.
 */
function postersOf(properties) {
  if (properties === null || typeof properties !== "object") return null;
  const owner = word(properties.owner);
  if (owner !== null) {
    const delegate = word(properties.delegate) ?? word(properties.helper);
    return delegate === null || delegate === owner ? [owner] : [owner, delegate];
  }
  const holder = word(properties.holder);
  return holder !== null && word(properties.bot) !== null ? [holder.split(" · ")[0].trim()] : null;
}

/** The posters from the first of `abouts` (texts, nearest first, null where there is none) that names any. */
function postersFromAbouts(abouts) {
  for (const text of abouts) {
    if (typeof text !== "string") continue;
    const found = postersOf(frontMatter(text));
    if (found !== null) return found;
  }
  return null;
}

const handleOf = (name) => {
  const bare = word(name)?.replace(/^@/, "").toLowerCase() ?? null;
  return bare === null || bare === "" ? null : `@${bare}`;
};

/**
 * Whether `who` is one of `posters`. `who` is `{person, bots}`: the person's handle (`@seyi` or `seyi`) and the bots
 * the connection speaks as (`[{bot, name}]`, mail names and card names). A connection speaking as a bot is that bot,
 * never its person, so a person's bot does not post in their area's memo by being theirs.
 */
function mayPost(posters, who) {
  if (!Array.isArray(posters) || posters.length === 0 || who === null || typeof who !== "object") return false;
  const bots = Array.isArray(who.bots) ? who.bots : [];
  if (bots.length > 0) {
    const names = new Set(bots.flatMap((each) => [each?.bot, each?.name].filter((n) => typeof n === "string" && n !== "").map(mailJoinName)));
    return posters.some((poster) => !poster.startsWith("@") && names.has(mailJoinName(poster)));
  }
  const person = handleOf(who.person);
  return person !== null && posters.some((poster) => poster.startsWith("@") && poster.toLowerCase() === person);
}

/** "@shyoh and billy", or the words for an area that names nobody. */
function postersWords(posters) {
  return Array.isArray(posters) && posters.length > 0 ? posters.join(" and ") : "this area's owner or the bot acting for them";
}

/**
 * Whether a save from `stored` to `next` asks anything of this module: it posts in a memo, or turns the memo on or
 * off. Cheap, so a door asks it before it reads any area.
 */
function memoAsked(stored, next) {
  const wasMemo = isReadOnly(stored);
  if (wasMemo !== isReadOnly(next)) return true;
  return wasMemo && addedMail(stored, next).length > 0;
}

/**
 * Null when the save may go, else the refusal in words that name who can post. `posters` is what `postersFromAbouts`
 * found for the note (null where no area names anyone, which leaves nobody able to post or to change the flag).
 */
function memoRefusal({ stored, next, posters, who }) {
  if (!memoAsked(stored, next)) return null;
  if (mayPost(posters, who)) return null;
  const names = postersWords(posters);
  if (isReadOnly(stored) !== isReadOnly(next)) {
    return posters === null
      ? "refused: only an area's owner or the bot acting for them makes its mail read-only, and no about.md above this note names one"
      : `refused: only ${names} can make this mail read-only or open it again`;
  }
  return `refused: this mail is read-only (a memo), so only ${names} can post here. You can still read it; to answer, write to them in your own mail`;
}

module.exports = {
  FLAG,
  addedMail,
  areaAboutPaths,
  frontMatter,
  isReadOnly,
  mayPost,
  memoAsked,
  memoRefusal,
  postersFromAbouts,
  postersOf,
  postersWords,
};
