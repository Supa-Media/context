/**
 * A group chat's roster of names for its guests and members, as kept in the chat's own ledger (Dev2, 2026-11-12;
 * Tex's code says why and keeps them from a text): `name` entries
 * `{guest|member, name, by?}` and `numbers` entries `{guests: [{guest, phone}]}`. The entries, how they fold into names,
 * and their reads through the chat's ledger handle (`ledger.read`) live here, with no imports but the name cleaner, so
 * the Tex page's contacts (`apps/mcp/src/http/texPage/contacts.js`) reads and writes them as Tex does.
 */

const { cleanName } = require("./personNameText.cjs");

const GUEST = /^guest-[0-9a-f]{4}$/;
const PHONE = /^\+[1-9]\d{6,14}$/;
/** A handle, as a chat's people are named (`groupNames.js` `namesOf`). */
const HANDLE = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** The most name entries a turn reads: a chat renames its guests far less often than this. */
const MAX_READ = 500;
const MAX_NAMES = 64;
const MAX_BY = 64;
/** The most other names one guest is shown with. */
const MAX_ALIASES = 8;

const newId = () => `name${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;

/** One name as a ledger entry; `by` is who said it, a handle or a guest label. */
function guestNameEntry(guest, name, { by = "", turn = null, at = Date.now() } = {}) {
  const said = typeof by === "string" ? by.replace(/[^a-z0-9-]/g, "").slice(0, MAX_BY) : "";
  return { v: 1, id: newId(), at, kind: "name", ...(turn ? { turn } : {}), guest, name, ...(said ? { by: said } : {}), text: `${guest} is ${name}` };
}

/**
 * Each guest's name and the other names they go by, from `name` entries. Every name ever kept stays (Dev2, 2026-11-27:
 * "keep all a person's aliases", as two other assistants do: they know one person goes by several names). The name a
 * guest gave themselves, the newest such, is their name; with none, the newest anyone gave (Dev2, 2026-11-27, "own
 * word wins"). The rest are `aliases`, newest first.
 */
function guestNamesFrom(entries) {
  const sorted = (Array.isArray(entries) ? entries : []).filter((entry) => entry?.kind === "name" && typeof entry.guest === "string" && GUEST.test(entry.guest));
  sorted.sort((a, b) => (Number(b?.at) || 0) - (Number(a?.at) || 0));
  const byGuest = new Map();
  for (const entry of sorted) {
    const name = cleanName(entry.name);
    if (name === "") continue;
    if (!byGuest.has(entry.guest)) {
      if (byGuest.size >= MAX_NAMES) continue;
      byGuest.set(entry.guest, []);
    }
    byGuest.get(entry.guest).push({ name, own: entry.by === entry.guest });
  }
  const primary = new Map([...byGuest].map(([guest, said]) => [guest, (said.find((entry) => entry.own) ?? said[0]).name]));
  // An old name that is now someone else's (a mix-up put right) is no longer one they go by.
  const current = new Set([...primary.values()].map((name) => name.toLowerCase()));
  const names = [];
  for (const [guest, said] of byGuest) {
    const name = primary.get(guest);
    const aliases = [];
    for (const entry of said) {
      const key = entry.name.toLowerCase();
      if (!current.has(key) && !aliases.some((alias) => alias.toLowerCase() === key) && aliases.length < MAX_ALIASES) aliases.push(entry.name);
    }
    names.push({ guest, name, ...(aliases.length > 0 ? { aliases } : {}) });
  }
  return names;
}

/**
 * Another name a member goes by, as a ledger entry `{member, name, by?}`. Guests and members are treated alike (Dev2,
 * 2026-11-27): a member is named by their account, and the other names people here call them are kept beside it, as a
 * guest's are ("i go by shyoh, sayo, victor, boss").
 */
function memberNameEntry(member, name, { by = "", turn = null, at = Date.now() } = {}) {
  const said = typeof by === "string" ? by.replace(/[^a-z0-9-]/g, "").slice(0, MAX_BY) : "";
  return { v: 1, id: newId(), at, kind: "name", ...(turn ? { turn } : {}), member, name, ...(said ? { by: said } : {}), text: `@${member} aka ${name}` };
}

/** Each member's other names, newest first, from `name` entries: `[{member, aliases}]`. */
function memberAliasesFrom(entries) {
  const sorted = (Array.isArray(entries) ? entries : []).filter((entry) => entry?.kind === "name" && typeof entry.member === "string" && HANDLE.test(entry.member));
  sorted.sort((a, b) => (Number(b?.at) || 0) - (Number(a?.at) || 0));
  const byMember = new Map();
  for (const entry of sorted) {
    const name = cleanName(entry.name);
    if (name === "") continue;
    if (!byMember.has(entry.member)) {
      if (byMember.size >= MAX_NAMES) continue;
      byMember.set(entry.member, []);
    }
    const aliases = byMember.get(entry.member);
    if (aliases.length < MAX_ALIASES && !aliases.some((alias) => alias.toLowerCase() === name.toLowerCase())) aliases.push(name);
  }
  return [...byMember].map(([member, aliases]) => ({ member, aliases }));
}

/** The chat's names from its ledger, one read: each guest's (`guestNamesFrom`) and each member's other names. */
async function readChatNames(ledger, chat) {
  if (ledger === null || ledger === undefined || typeof ledger.read !== "function") return { guests: [], members: [] };
  try {
    const read = await ledger.read(chat, { before: Number.MAX_SAFE_INTEGER, kinds: ["name"], limit: MAX_READ });
    return { guests: guestNamesFrom(read?.entries ?? []), members: memberAliasesFrom(read?.entries ?? []) };
  } catch (error) {
    console.log(JSON.stringify({ event: "group_guest_names_unread", reason: String(error?.name ?? "error").slice(0, 40) }));
    return { guests: [], members: [] };
  }
}

/** The chat's guest names from its ledger, newest per guest; none when it can't be read. */
async function readGuestNames(ledger, chat) {
  return (await readChatNames(ledger, chat)).guests;
}

/** The newest `numbers` entry's guests, or null when there is none or it can't be read. */
async function readGuestNumbers(ledger, chat) {
  if (ledger === null || ledger === undefined || typeof ledger.read !== "function") return null;
  try {
    const read = await ledger.read(chat, { before: Number.MAX_SAFE_INTEGER, kinds: ["numbers"], limit: 1 });
    const entry = (read?.entries ?? [])[0];
    if (entry?.kind !== "numbers" || !Array.isArray(entry.guests)) return null;
    return entry.guests.filter((guest) => GUEST.test(guest?.guest ?? "") && PHONE.test(guest?.phone ?? "")).map(({ guest, phone }) => ({ guest, phone }));
  } catch {
    return null;
  }
}

module.exports = {
  GUEST,
  PHONE,
  HANDLE,
  MAX_NAMES,
  MAX_ALIASES,
  guestNameEntry,
  guestNamesFrom,
  memberNameEntry,
  memberAliasesFrom,
  readChatNames,
  readGuestNames,
  readGuestNumbers,
};
