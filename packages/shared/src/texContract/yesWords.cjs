/**
 * Whether a texted text says yes or no, read in code (Tex's code, which settles a
 * held ask on one before any model runs, and `apps/mcp/src/tools/texTurnYes.js`, which reads a turn's kept words the
 * same way over Tex's MCP door). Pure.
 */

/** A text that is nothing but yes, or nothing but no; anything else goes to the model. */
const YES = /^\s*(?:yes|yes please|yep|yeah|yup|ok|okay|k|sure|do it|go ahead|go for it|confirm|confirmed|approve|approved|allow|y|sounds good|looks good|perfect|lgtm|\u{1F44C})\s*[.!]*\s*$/iu;
const NO = /^\s*(?:no|nope|no thanks|don'?t|cancel|stop|deny|denied|never ?mind|forget it|drop it|n|\u{1F44E}[\u{1F3FB}-\u{1F3FF}]?)\s*[.!]*\s*$/iu;

/*
  A yes said the way people say it (Dev, 2026-10-19: "yes, send it, yes, file
  it, yes, please. These all count as yes"): a yes word followed only by
  phrases that release what was shown, or one of those phrases alone. A fixed
  list, anchored at both ends, so "yes but send it to Sam" is still more than
  a yes and goes to the model.
*/
// Each says to go ahead. Courtesies alone ("ok thanks", "great") are an
// acknowledgement, not a send, so they are left out on purpose.
const RELEASE =
  String.raw`(?:please|send it|send them|send that|send|file it|file that|file|do it|go ahead|go for it|make the change|book it|add it|` +
  String.raw`looks good|sounds good)`;
const SEP = String.raw`[\s,.!-]+`;
const RELEASED_YES = new RegExp(
  String.raw`^\s*(?:(?:yes|yep|yeah|yup|ok|okay|sure|y)(?:${SEP}${RELEASE})+|(?:send it|send them|file it|send that|file that|send)(?:${SEP}${RELEASE})*)\s*[.!]*\s*$`,
  "i",
);

/*
  A yes said in a sentence (Dev2, 2026-10-22: "yes please send it already sent
  👍" got nothing, after a 👍 that got nothing). A text whose every word is
  one of these, with at least one that says yes or says to send it, is a yes.
  Any other word, "but", "to", a name, "not", sends it to the model, so "yes
  but send it to Sam" and "did you send it" are still not a yes.
*/
const SAYS_YES = new Set(["yes", "yess", "yesss", "yep", "yeah", "yea", "ya", "yup", "y", "\u{1F44D}", "\u2705", "\u2714"]);
const SAYS_SEND = new Set(["send", "file", "confirm", "confirmed", "approve", "approved"]);
const ALSO_SAID = new Set([
  ...SAYS_YES, ...SAYS_SEND,
  // "send the draft" is the in-app approval card's reply (Dev2, 2026-11-20). "draft" alone is no verdict: it says no yes and no send.
  "draft", "drafts",
  "ok", "okay", "k", "sure", "please", "pls", "plz", "it", "them", "that", "this", "now", "already", "just", "go", "ahead", "do",
  "for", "right", "away", "asap", "the", "message", "email", "dm", "text", "again", "thanks", "thank", "you", "ty", "sent", "so",
  "and", "then", "absolutely", "definitely", "of", "course", "lol", "haha", "\u{1F64F}", "\u{1F525}", "\u2764", "\u{1F44C}",
]);

/** The words of a short text, emoji as words of their own, punctuation dropped. */
function wordsOf(text) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u{1F3FB}-\u{1F3FF}\uFE0F\u200D]/gu, "")
    .replace(/(\p{Extended_Pictographic}|\u2705|\u2714)/gu, " $1 ")
    .replace(/[^\p{L}\p{N}\p{Extended_Pictographic}\u2705\u2714]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/** Whether a text is a yes said in a sentence. */
function sentenceYes(text) {
  const words = wordsOf(text);
  if (words.length === 0 || words.length > 12 || !words.every((word) => ALSO_SAID.has(word))) return false;
  if (words.some((word) => SAYS_YES.has(word) || SAYS_SEND.has(word))) return true;
  // "go ahead", "do it": a release in two words.
  return words.includes("ahead") || (words.includes("do") && words.includes("it"));
}

/** Words that take a yes back, or hold it: a text with any of them is never a yes by its sentences alone. */
const HELD_BACK = /\b(?:not|don'?t|dont|wait|hold|but|unless|instead|change|edit|fix)\b/i;

/**
 * Whether a text says yes in one of its sentences, for an email Tex showed (`emailGate.js` `saidYes`): "send it from my
 * gmail. draft is good. go ahead" is a yes; "what else is on thursday?" and "go ahead but change the time" are not. A
 * whole-text yes (`approvalVerdict`) is one too.
 */
function saysYes(text) {
  if (approvalVerdict(text) === "approve") return true;
  if (typeof text !== "string" || text.length > 300 || HELD_BACK.test(text)) return false;
  const sentences = text.split(/[.!?\n]+/).map((part) => part.trim()).filter(Boolean);
  return sentences.some((part) => approvalVerdict(part) === "approve") && !sentences.some((part) => approvalVerdict(part) === "deny");
}

function approvalVerdict(text) {
  if (typeof text !== "string") return null;
  if (YES.test(text) || RELEASED_YES.test(text) || sentenceYes(text)) return "approve";
  if (NO.test(text)) return "deny";
  return null;
}

module.exports = { approvalVerdict, saysYes };
