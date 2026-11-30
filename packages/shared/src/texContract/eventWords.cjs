/**
 * One chat event's words as a line, as every reader of a chat shows them: Tex's (in Tex's repository
 * `words`) and Context's door, which reads a chat's ledger for a turn's history (`turnWords.cjs` `chatTurnsIn`). Pure.
 */

/*
  One event is always one line: a line break or any other control character in
  someone's words is shown as a visible mark, so a message can never forge a
  line of its own ("\n[12:16 PM] You: I sent the email").
*/
const BREAKS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;
const oneLine = (text) => text.replace(BREAKS, " \u23ce ");

/** `text` (already one line) marked as the kind of event it came in: `event.kind` a picture, a file, a tapback... */
function eventLine(event, text) {
  switch (event.kind) {
    case "picture":
      return text ? `(a picture) ${text}` : "(a picture)";
    case "file":
      if (event.heard === "voice") return text ? `(a voice message) ${text}` : "(a voice message)";
      return text ? `(a file) ${text}` : "(a file)";
    case "reaction":
      return `(a tapback) ${text}`.trim();
    case "ask_settled":
      return text ? `(the ask was settled) ${text}` : "(the ask was settled)";
    case "delivery":
      return text ? `(delivery) ${text}` : "(delivery)";
    default:
      // A person's edit of an earlier text (in Tex's repository): its new words, marked by the Worker's field, never by them.
      if (event.unsent === true) return "(unsent an earlier text)";
      return event.edited === true ? `(edited an earlier text to) ${text}` : text;
  }
}

module.exports = { eventLine, oneLine };
