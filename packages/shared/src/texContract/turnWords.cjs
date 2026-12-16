/**
 * The person's own words this turn, for the sharing judge (`privacy/judge.js`, through `tools/session.js`): what
 * they sent, after the last thing they were told, so a bare "yeah do it" reads as the answer to the question it
 * answers. A routine's words are its own note instead, never the last run's answer (`texEntryPoint.js`). Tex keeps
 * the conversation (`agent/conversation.js`); the gateway only reads the words a turn hands it.
 */

/** The most of the last answer the judge is shown: its end, where a question is. */
const MAX_ANSWER = 1_000;

const { eventLine, oneLine } = require("./eventWords.cjs");

/** Words that make a reply a bare yes or no ("yes", "ok do it", "nah"), which names nothing it agrees to. */
const BARE_WORDS = new Set(
  "yes yeah yea yep yup ya y sure ok okay k kk alright fine no nope nah n do it go ahead for please pls sounds good thanks thank you".split(" "),
);
const asks = (text) => text.includes("?");
const bare = (words) =>
  String(words)
    .toLowerCase()
    .split(/[^\p{L}\p{N}']+/u)
    .filter((word) => word !== "")
    .every((word) => BARE_WORDS.has(word));

/**
 * Tex's last text before the person's words, and, when that text asked nothing and the person said more than a bare
 * yes or no ("yes, join it" after Tex answered something else), Tex's newest earlier question too: the person may be
 * answering that one. A bare yes is still read against the last text alone, so a stray "yes" never reaches back to an
 * older offer.
 */
function wordsOfTurn(history, question) {
  const answers = [...history].reverse().filter((turn) => turn.role === "assistant" && typeof turn.text === "string" && turn.text !== "");
  const lastAnswer = answers[0]?.text ?? "";
  if (!lastAnswer) return question;
  const earlier = !asks(lastAnswer) && !bare(question) ? answers.slice(1).find((turn) => asks(turn.text))?.text ?? "" : "";
  const before = earlier ? `Assistant, earlier: ${earlier.slice(-MAX_ANSWER)}\n` : "";
  return `${before}Assistant: ${lastAnswer.slice(-MAX_ANSWER)}\nPerson: ${question}`;
}

/** The most turns of the chat a door turn keeps, each side counted: the Mail checker's twelve (`agent/mailChecker.js`). */
const MAX_CHAT_TURNS = 12;
/** Each kept turn is cut to this, from its end. */
const MAX_TURN_CHARS = 2_000;
/** Events that are no text of anybody's (`agent/ledgerConversation.js` `SKIPPED_EVENTS`). */
const SKIPPED_EVENTS = new Set(["delivery", "ask_settled"]);

const said = (entry) => (typeof entry?.text === "string" ? entry.text.trim() : "");
/** A person's text as the conversation shows it (`eventWords.cjs`), labelled by its sender in a group. */
function personLine(entry, group) {
  const shown = eventLine({ ...entry, kind: entry.event }, oneLine(typeof entry.text === "string" ? entry.text : "")).trim();
  if (!group) return shown;
  const name = typeof entry.from?.name === "string" ? entry.from.name.trim().replace(/^@*/, "") : "";
  return `${name === "" ? "Someone" : `@${name}`}: ${shown}`;
}

/**
 * The chat's last turns before this one, `[{ role, text }]` oldest first, from its ledger's entries (any order), as
 * the conversation rebuilt from that ledger shows them (`agent/ledgerConversation.js`): a run of the person's texts is
 * one user turn; Tex's texts of one answered turn (a turn with a `reply` entry, not a note sent by itself) one
 * assistant turn; a line the texting Worker sent with no model, or a note Tex texted, one too. The texts after the last
 * thing the chat was told are this turn's own and are left off. Context reads it from the ledger it holds when the
 * inbound handoff keeps a turn's words (`apps/mcp/src/tools/texTurnHistory.js`), so the door's judge and Mail checker
 * read what the in-process turn's read, and never anything a call sends. `group` labels each text with its sender.
 */
function chatTurnsIn(entries, { group = false } = {}) {
  const list = (Array.isArray(entries) ? entries : []).filter((entry) => entry !== null && typeof entry === "object").sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const replied = new Set(list.filter((entry) => entry.kind === "reply" && typeof entry.turn === "string").map((entry) => entry.turn));
  const byItself = new Set(list.filter((entry) => entry.kind === "note" && typeof entry.turn === "string").map((entry) => entry.turn));
  const turns = [];
  // A run of their texts is one question.
  const ask = (text) => {
    if (text === "") return;
    const last = turns.at(-1);
    if (last?.role === "user") last.text = `${last.text}\n${text}`;
    else turns.push({ role: "user", text });
  };
  let answering = null;
  for (const entry of list) {
    const from = entry.from?.kind;
    if (entry.kind === "text" && from === "person" && !SKIPPED_EVENTS.has(entry.event)) {
      answering = null;
      ask(personLine(entry, group));
    } else if (entry.kind === "text" && from === "tex" && entry.delivered !== false && said(entry) !== "") {
      const turn = entry.turn;
      if (typeof turn !== "string" || !replied.has(turn) || byItself.has(turn)) continue;
      if (answering === turn) turns.at(-1).text = `${turns.at(-1).text}\n${said(entry)}`;
      else {
        turns.push({ role: "assistant", text: said(entry) });
        answering = turn;
      }
    } else if (entry.kind === "text" && from === "system" && entry.told === undefined && entry.delivered !== false && said(entry) !== "") {
      answering = null;
      turns.push({ role: "assistant", text: said(entry) });
    } else if (entry.kind === "note" && entry.others !== true && entry.backfill === undefined && said(entry) !== "") {
      answering = null;
      turns.push({ role: "assistant", text: said(entry) });
    }
  }
  while (turns.length > 0 && turns.at(-1).role === "user") turns.pop();
  return turns.slice(-MAX_CHAT_TURNS).map((turn) => ({ role: turn.role, text: turn.text.slice(-MAX_TURN_CHARS) }));
}

/** A kept history read back strictly: `[{ role, text }]`, or [] for anything else. */
function keptTurns(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((turn) => turn !== null && typeof turn === "object" && (turn.role === "user" || turn.role === "assistant") && typeof turn.text === "string")
    .slice(-MAX_CHAT_TURNS)
    .map((turn) => ({ role: turn.role, text: turn.text.slice(-MAX_TURN_CHARS) }));
}

module.exports = { MAX_ANSWER, MAX_CHAT_TURNS, MAX_TURN_CHARS, chatTurnsIn, keptTurns, wordsOfTurn };
