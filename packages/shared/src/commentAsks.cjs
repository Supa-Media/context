"use strict";

/**
 * A comment thread read as the four messages of mail (SUPA-493, `docs/decisions/note-mail-four-messages.md`):
 *
 *   Ask      a comment that tags someone: they owe its writer an answer
 *   Answer   a reply by whoever was asked. It waits with whoever asked
 *   Accept   the thread resolved, or a plain "thanks", by whoever asked
 *   Update   any other comment: nobody owes anything for it
 *
 * Whoever asked, writing again with no tag once they were answered, asks the same ones again, as in mail. Nothing new is
 * kept: who owes what is read from the thread's own lines every time. Pure.
 */

const { commentTags, commentRoles } = require("./commentTags.cjs");
const { mailJoinName } = require("./mailJoinName.cjs");

/** "Thanks!", "Perfect, thank you" and the like, and nothing else in it: an answer accepted in words. */
const WORD = "(?:thanks|thank you|thx|ty|perfect|great|awesome|love it|looks good|all good|got it|sounds good|nice|accepted|👍|🙏|❤️)";
const THANKS = new RegExp(`^${WORD}(?:[\\s!.,]*(?:and\\s+)?(?:so much|a lot|for (?:this|that)|${WORD}))*[\\s!.]*$`, "iu");
const isThanks = (text) => typeof text === "string" && text.length <= 60 && THANKS.test(text.trim());

const TAGS = /(^|[^\w@/.])@(?:role:)?[a-z0-9][a-z0-9_.-]*/gi;
/** Thanks that only name who they are for ask nobody. */
const isThanksTo = (text) => isThanks(String(text ?? "").replace(TAGS, "$1").replace(/\s*,\s*$/, "").replace(/^\s*,\s*/, ""));

const FOR = /^(.+) for (@[a-z0-9][a-z0-9_.-]*)$/i;
const plain = (name) => (String(name).trim().startsWith("@") ? `@${String(name).trim().slice(1).toLowerCase()}` : mailJoinName(String(name).trim()));

/** Who a comment is by: `{ key, answersFor }`. "Grok Bot for @ada" is the bot's, and answers what `@ada` was asked. */
function writerOf(author) {
  const wrote = String(author ?? "").trim();
  const acting = FOR.exec(wrote);
  return acting === null ? { key: plain(wrote), answersFor: [] } : { key: plain(acting[1]), answersFor: [plain(acting[2])] };
}

/**
 * Who owes what in a thread after its lines: `{ asks, opener }`. Each ask is `{ to, by, at, answered }`: who was asked and
 * by whom, when, and the time of the answer that waits to be accepted, or null. `opener` wrote the first comment. `last`
 * is what the newest line did: who it asked `again`, whose asks it `answers`, and whether it was only thanks.
 *
 * @param {{ events: { kind: string, author: string, at: string, text: string }[] }} thread
 * @param {{ nameOf?: (tag: string) => string | null, keyOf?: (author: string) => string | null, alsoAs?: (key: string) => Iterable<string> }} [who]
 *   `nameOf` a tag as the one it asks (null asks nobody); `keyOf` a writer as they are named; `alsoAs` the positions they work
 */
function commentAsks(thread, { nameOf = (tag) => (tag.startsWith("role:") ? tag : tag === "tex" ? null : tag), keyOf = null, alsoAs = () => [] } = {}) {
  let asks = new Map();
  let ended = null;
  let opener = null;
  const last = { again: [], answers: [], thanks: false };
  const same = (a, b) => a.replace(/^@/, "") === b.replace(/^@/, "");
  for (const event of Array.isArray(thread?.events) ? thread.events : []) {
    Object.assign(last, { again: [], answers: [], thanks: false });
    if (event.kind === "resolved") {
      ended = asks;
      asks = new Map();
      continue;
    }
    if (event.kind === "reopened") {
      if (ended !== null && asks.size === 0) asks = ended;
      ended = null;
      last.again = [...asks.values()].filter((ask) => ask.answered === null).map((ask) => ask.to);
      continue;
    }
    if (event.kind !== "comment") continue;
    const writer = writerOf(event.author);
    const by = keyOf?.(event.author) ?? writer.key;
    opener ??= by;
    const thanks = isThanksTo(event.text);
    const mine = [...asks.values()].filter((ask) => ask.answered !== null && same(ask.by, by));
    if (thanks) {
      last.thanks = true;
      for (const ask of mine) asks.delete(ask.to);
      continue;
    }
    const named = [...new Set([...commentTags(event.text), ...commentRoles(event.text)].map(nameOf).filter((name) => typeof name === "string" && !same(name, by)))];
    const as = [by, ...writer.answersFor, ...alsoAs(by)];
    const owed = [...asks.values()].filter((ask) => ask.answered === null && as.some((name) => same(name, ask.to)));
    // Naming only somebody else asks them first: what the writer owes is still owed.
    const answers = owed.filter((ask) => named.length === 0 || named.some((name) => same(name, ask.by)));
    for (const ask of answers) ask.answered = event.at;
    last.answers = [...new Set(answers.map((ask) => ask.by))];
    last.again = named.length === 0 && owed.length === 0 ? mine.map((ask) => ask.to) : [];
    for (const to of [...named.filter((name) => !answers.some((ask) => same(ask.by, name))), ...last.again]) asks.set(to, { to, by, at: event.at, answered: null });
  }
  return { asks: [...asks.values()], opener, last };
}

/**
 * Who alone may resolve this thread, or null where `author` may: whoever asked first of what is still open, and with
 * nothing open, the person who began it where `author` is a bot, so a bot never puts away what a person came to say.
 */
function resolvedOnlyBy(thread, author) {
  const { asks, opener } = commentAsks(thread);
  const { key } = writerOf(author);
  const [first] = asks;
  const whose = first !== undefined ? first.by : opener !== null && opener.startsWith("@") && !key.startsWith("@") ? opener : null;
  return whose === null || whose === key ? null : whose;
}

module.exports = { commentAsks, isThanks, resolvedOnlyBy, writerOf };
