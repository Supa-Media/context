/**
 * The pure half of a broken mailbox, said where the person will hear it (`agent/mailHealth.js`, where the reasons
 * are; `docs/decisions/communications/mail-health.md`): what each state means and the lines an agent is told. Shared,
 * because `orient` (`orient/tool.js`) names a mailbox the person must act on, and Tex's check-ins and routines say
 * the same.
 */

/** The states that need the person: only they can fix these. */
const NEEDS_PERSON = new Set(["needs_reconnect", "store_full"]);
/** The states worth a word to the person: those, and a mailbox silent for hours. */
const WORTH_SAYING = new Set([...NEEDS_PERSON, "stale"]);

/** How the person reconnects, in the tool names this caller has. */
const RECONNECT_V2 = "they reconnect with manage connect_google";
const RECONNECT_OLDER = "they reconnect with connect_google";

/**
 * The person's mailboxes, from the control plane. Empty when this store has
 * no way to ask, the caller may not read them, or the control plane could not
 * answer: a mailbox that cannot be checked is never news.
 */
async function readMailHealth(store) {
  if (typeof store?.mailHealth?.read !== "function") return [];
  try {
    const mailboxes = await store.mailHealth.read();
    return Array.isArray(mailboxes) ? mailboxes : [];
  } catch {
    return [];
  }
}

function since(at, now) {
  if (typeof at !== "number") return "it was connected";
  const hours = Math.max(1, Math.round((now - at) / 3_600_000));
  return hours < 48 ? `${hours} hours ago` : `${Math.round(hours / 24)} days ago`;
}

/** One mailbox, as an agent is told it: what is wrong and what the person does. Null when nothing is. */
function mailboxLine(mailbox, now, { v2 = true } = {}) {
  const reconnect = v2 ? RECONNECT_V2 : RECONNECT_OLDER;
  switch (mailbox?.state) {
    case "needs_reconnect":
      return `${mailbox.address} needs reconnecting: Google stopped letting Context read it, so new mail is not arriving. Tell the person once; ${reconnect}.`;
    case "store_full":
      return `${mailbox.address} is full: it reached its mail storage limit, so new mail is not being saved. Tell the person once; it will not clear on its own.`;
    case "stale":
      return `${mailbox.address} has not synced since ${since(mailbox.lastSyncedAt, now)}, so recent mail may be missing from their notes. Mention it once; if it goes on, ${reconnect}.`;
    default:
      return null;
  }
}

/** `orient`'s section: only a mailbox the person must act on. Null when none needs them. */
function orientMailSection(mailboxes, now, { v2 = true } = {}) {
  const lines = mailboxes.filter((mailbox) => NEEDS_PERSON.has(mailbox.state)).map((mailbox) => mailboxLine(mailbox, now, { v2 }));
  if (lines.length === 0) return null;
  return `## Mail connections\n${lines.map((line) => `- ${line}`).join("\n")}`;
}

module.exports = { NEEDS_PERSON, WORTH_SAYING, readMailHealth, since, mailboxLine, orientMailSection };
