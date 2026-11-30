/**
 * The Mail checker's entries in the chat's ledger (`agent/workEntries.js`, where the rest of a turn's work entries
 * are; Dev2, 2026-11-02, `docs/decisions/texting-assistant/chat-ledger.md`): what it made of an email and how the
 * person settled it. Shared, because the gateway's email gate (`tools/emailGate.js`) writes them onto the session's
 * ledger and Tex writes the settling (`settledMail`). Never in the way of an email: the writer never throws.
 */

const MAX_LINE = 200;
const newId = () => crypto.randomUUID().replace(/-/g, "");
const squash = (value) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");
const cut = (value, max) => {
  const text = squash(value);
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
};
const turnOf = (turn) => (typeof turn === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(turn) ? { turn } : {});

/** The id a held email's check is kept under, so its settling names it (`settledMail`). */
const heldCheckId = (askId) => `mc${String(askId).replace(/[^A-Za-z0-9]/g, "").slice(0, 60)}`;

/** A `mail_check` entry. `verdict`: sent, waiting or stopped; `ref`: the check a settling answers. */
function mailEntry(email, { verdict, why = "", answer = "", from = "your texts", id = newId(), ref = null, ask = null, turn = null, at = Date.now() }) {
  return {
    v: 1,
    id,
    at,
    kind: "mail_check",
    ...turnOf(turn),
    to: cut([...(email?.to ?? []), ...(email?.cc ?? [])].join(", "), MAX_LINE),
    subject: cut(email?.subject, MAX_LINE),
    verdict,
    why: cut(why, MAX_LINE),
    ...(typeof answer === "string" && answer.trim() ? { answer: answer.trim().slice(0, 2_000) } : {}),
    from,
    ...(ask ? { ask } : {}),
    ...(ref ? { ref } : {}),
  };
}

/** What the Mail checker's verdict reads as: stopped on its "no", waiting while held for their yes, sent on their yes to an offer. */
function mailVerdict(checked, options = {}) {
  const said = typeof checked?.answer === "string" && checked.answer ? { answer: checked.answer } : {};
  return { ...verdictOf(checked, options), ...said };
}

function verdictOf(checked, { held = false, sent = false }) {
  if (sent) return { verdict: "sent", why: "They agreed to it in the chat" };
  if (checked?.verdict === "no") return { verdict: "stopped", why: checked.reason || "It went against what they said" };
  if (held) return { verdict: "waiting", why: checked?.reason || "Waiting for their yes" };
  return { verdict: "stopped", why: checked?.reason ?? "" };
}

/** An email the Mail checker read, written to the ledger; a session with no ledger keeps nothing. */
function recordMail(session, email, { verdict, why, answer = "", ask = null }) {
  const ledger = session?.ledger;
  if (!ledger) return;
  const work = session.ledgerWork ?? {};
  try {
    ledger.write(mailEntry(email, { verdict, why, answer, from: work.from, turn: work.turn, ...(ask ? { id: heldCheckId(ask), ask } : {}) }));
  } catch {
    // The ledger's line costs the ledger, never the email.
  }
}

module.exports = { MAX_LINE, newId, squash, cut, turnOf, heldCheckId, mailEntry, mailVerdict, recordMail };
