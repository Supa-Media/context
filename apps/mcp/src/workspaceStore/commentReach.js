/**
 * Whether a person may open a note, decided in the workspace object for someone who is not the caller: what a mention
 * needs (projects/doc-collaboration, part 1: "someone who can't open the note can't be mentioned"). The same
 * permission check every read here goes through (`canSee` over the held rules), with the person's clearance built the
 * way their own read would be built:
 *
 *   - **A member** (this object decides its members, home `object`): `judgedReader` over the names their row grants
 *     give them (`accessNamesFor`), `private` only for an owner, as `serve.js` `judgeFor` judges their own reads.
 *   - **Anyone else**: the names the grant rows give their account, read as a guest, as `grantView.js` judges them.
 *
 * Where this object cannot decide (its notes or members not here yet, no rules held, nobody known by that handle) the
 * answer is `null`, and every caller treats `null` as "may not": a mention is refused, a ping is not queued. A grant to
 * a group on one note is not counted toward a person here (their group ids are not kept beside their member row), so
 * such a person is refused rather than let through. It never widens: it can only say no where a read would say yes.
 *
 * Also here: a note's owner (its `owner:` front matter, else a personal workspace's own person) and a person's
 * delegate (their person card's `delegate:`), the two other facts that decide who a comment is for.
 */

import { canSee, PrivacyOverrides, READS_AS_GUEST } from "../privacy/engine.js";
import { accessNamesFor } from "../privacy/rowAccess.js";
import { HOMES } from "./api.js";
import { ACCESS_HOMES } from "./access.js";
import { judgedReader } from "./members.js";
import { handleKey } from "./handleCache.js";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import areaBots from "../../../../packages/shared/src/areaBots.cjs";

const { cardMailName, cardOwner } = botFolders;
const { mailJoinName } = areaBots;

function parsed(held) {
  const overrides = new PrivacyOverrides();
  for (const note of held.notes) overrides.set(note.path, note.visibility);
  return { rules: held.folders.map((folder) => ({ prefix: folder.prefix, vis: folder.visibility })), overrides };
}

const UNDECIDED = () => null;

/**
 * `(path) => true | false | null` for one person: whether they may open a note, or `null` where this object cannot
 * decide. Their membership, names and the rules are read once, here, so asking about many notes costs one check each.
 * Use it within one synchronous pass and let it go: it does not see a grant or a rule that changes after.
 *
 * @param {{rows: any, members?: any, access?: any}} store
 */
export function personReader(store, userId, now = Date.now()) {
  const { rows, members, access } = store;
  if (typeof userId !== "string" || userId === "") return UNDECIDED;
  if (rows?.home?.() !== HOMES.OBJECT || !members || members.home() !== ACCESS_HOMES.OBJECT || !access) return UNDECIDED;
  const judged = access.judged(now);
  if (judged === null) return UNDECIDED;
  const reads = (scope, held, tokens) => {
    const { rules, overrides } = parsed(held);
    return (path) => (typeof path === "string" ? canSee(path, scope, rules, overrides, tokens) : null);
  };
  const member = members.member(userId);
  if (member !== null) {
    const held = rows.rules("member");
    if (held === null) return UNDECIDED;
    const names = accessNamesFor({ userId, member: true }, judged);
    const reader = judgedReader(members, { userId, scope: member.role === "owner" ? "private" : "team", groups: names });
    return reader === null ? UNDECIDED : reads(reader.scope, held, reader.tokens);
  }
  const held = rows.rules("guest");
  if (held === null) return UNDECIDED;
  const names = accessNamesFor({ userId, emails: [] }, judged);
  if (names.length === 0) return (path) => (typeof path === "string" ? false : null);
  return reads("team", held, new Set([...names, READS_AS_GUEST]));
}

/** `personReader` for one note. */
export const personSees = (store, userId, path, now = Date.now()) => personReader(store, userId, now)(path);

/**
 * The account a handle belongs to, as this object was told: by a signed-in person's own session or the control
 * plane's answer (`commentPings.js` `learn`), else the handle cache's user entry (`handleCache.js`). Null when unknown.
 */
export function userOfHandle(store, pings, handle, now = Date.now()) {
  const told = pings.userOf(handle);
  if (told !== null) return told;
  const cached = typeof store.handles?.get === "function" ? store.handles.get(handleKey(handle) ?? "", now) : null;
  return cached?.kind === "user" ? cached.id : null;
}

/** `personReader` for the person `@handle`: a list of notes is judged with one of these, never a `handleSees` a note. */
export function handleReader(store, pings, handle, now = Date.now()) {
  // A personal workspace's own person opens every note in it.
  const own = ownerHandle(store);
  if (own !== null && own === String(handle).replace(/^@/, "").toLowerCase()) return () => true;
  const userId = userOfHandle(store, pings, handle, now);
  return userId === null ? UNDECIDED : personReader(store, userId, now);
}

/** Whether the person `@handle` may open `path`: true, false, or null where it can't be decided (treated as no). */
export const handleSees = (store, pings, handle, path, now = Date.now()) => handleReader(store, pings, handle, now)(path);

/** A personal workspace's own handle (`@ada`'s workspace → `ada`), or null for a shared one or one not told yet. */
export function ownerHandle(store) {
  const identity = typeof store.members?.getMeta === "function" ? store.members.getMeta("identity") : null;
  return identity?.kind === "personal" && typeof identity.slug === "string" ? identity.slug.toLowerCase() : null;
}

const word = (value) => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);

/**
 * The note's owner: its `owner:` front matter when that names a person (`@handle`) or a bot (`owner: Steve Jobs`, as
 * `botOf` finds its card by mail name, answered as that mail name), else a personal workspace's own person; null
 * otherwise (a shared workspace's note with no owner line tells no owner of new threads).
 *
 * A bot named as owner is told too (Seyi's pins on a mock in a note owned by Steve Jobs reached nobody, 2026-12-05):
 * most project notes name their owning bot by its card's name, not by an `@handle`.
 */
export function noteOwner(store, props, botOf = () => null) {
  return noteOwners(store, props, botOf)[0] ?? null;
}

/**
 * Every owner a note's `owner:` list names, each as `noteOwner` answers one: a project with two owners (`owner: [@ada,
 * Grok Bot]`) tells both of a new thread (Seyi, 2026-12-07: "comments go to the project owners inbox").
 * One line is one owner, as the app's `ownersOf` reads it. Names no person or card answers to are left out; with none left, a personal workspace's own person, else nobody.
 */
export function noteOwners(store, props, botOf = () => null) {
  const raw = props?.owner;
  const words = (Array.isArray(raw) ? raw : [raw]).map(word).filter((each) => each !== null);
  const found = [];
  for (const said of words) {
    if (/^@[a-z0-9][a-z0-9._-]{0,63}$/i.test(said)) found.push(said.toLowerCase());
    else if (!said.startsWith("@")) {
      const bot = botOf(mailJoinName(said));
      if (typeof bot === "string" && bot !== "") found.push(bot);
    }
  }
  if (found.length > 0) return [...new Set(found)];
  const own = ownerHandle(store);
  return own === null ? [] : [`@${own}`];
}

/** A note's front matter, read from its facts, or null. Read here, unfiltered: nothing of it is handed to a reader. */
export function propsOf(facts, path) {
  if (typeof facts?.props !== "function") return null;
  try {
    const found = facts.props({ paths: [path] }, () => true).props?.[0];
    if (!found || found.sealed) return null;
    return JSON.parse(found.props ?? "null")?.properties ?? null;
  } catch {
    return null;
  }
}

/**
 * The bot a person's mentions go to first: their person card's `delegate:` (`<areas>/people/<handle>.md`,
 * `kind: person`), as the mail name that bot's card signs. Null where the person has no card or no delegate.
 */
export function delegateOf(bots, facts, areasRoot, handle) {
  const root = typeof areasRoot === "function" ? areasRoot() : areasRoot;
  const name = String(handle ?? "").replace(/^@/, "").toLowerCase();
  if (typeof root !== "string" || root === "" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name)) return null;
  const props = propsOf(facts, `${root}/people/${name}.md`);
  if (props === null || props.kind !== "person" || bots?.texSits?.(`@${name}`) === true) return null;
  const delegate = word(props.delegate);
  if (delegate === null || delegate.startsWith("@")) return null;
  // Only a bot the person owns holds their mentions (its card in `bots/<handle>/` or `belongs_to: "@handle"`): a card
  // anyone may edit must not send another person's mentions, and the notes they name, to somebody else's bot.
  const card = typeof bots?.cardOf === "function" ? bots.cardOf(delegate) : null;
  if (card === null || cardOwner(card) !== `@${name}`) return null;
  const mail = cardMailName(card);
  return typeof mail === "string" && mail !== "" && mail !== "tex" ? mail : null;
}
