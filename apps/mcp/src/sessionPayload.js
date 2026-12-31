/**
 * The control plane's answer about a token, read into the session the gateway serves a request with (`session.js`).
 *
 * `normalizeSession` is the whole of it: a payload that is not the documented shape is refused, never coerced, and
 * the group chat's own fields (its pin, its home, its key) are honoured for the group client alone. Moved out of
 * `session.js`, which was at its line limit (`docs/decisions/repository-and-review.md`).
 */

import { ROW_NAME_PATTERN } from "./privacy/rowAccess.js";
import { FLAG_ID_PATTERN, MAX_PERSON_FLAGS } from "./workspaceStore/personFlags.js";
import { MAX_ALIASES } from "./workspaceStore/access.js";

/** A refusal the caller may see. Carries no tenant detail, ever. */
export class SessionRefusal extends Error {
  constructor(status, code, description) {
    super(code);
    this.name = "SessionRefusal";
    this.status = status;
    this.code = code;
    this.description = description;
  }
}

/** The group chat's client (`agent/groupTurn.js`); the one a setup-only pin is honoured for. */
const TEXTS_GROUP_CLIENT = "context_texts_group";
const TEXTS_CLIENT = "context_texts";
/** A group chat's home: `tex/groups/<words>` (`apps/convex/functions/lib/textGroupHome.ts`). */
const CHAT_HOME_PATTERN = /^tex\/groups\/[a-z]+(?:-[a-z]+){1,4}$/;
/** A group chat's key (`textGroups.groupKey`): the sha256, in hex, that names the chat's Tex object (`store/texRouting.js`). */
const CHAT_KEY_PATTERN = /^[0-9a-f]{64}$/;
const MAIL_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
const HELPER_ID_PATTERN = /^hlp_[0-9a-f]{16}$/;
/** `bots/<bot>/helpers/<file>.md` or `bots/<owner>/<bot>/helpers/<file>.md` (`apps/convex/functions/botHelpers.ts`). */
const HELPER_NOTE_PATTERN = /^(?:[^\s]{1,200}\/)?bots\/(?:[a-z0-9][a-z0-9-]{0,39}\/)?[a-z0-9][a-z0-9-]{0,39}\/helpers\/[^\s/]{1,200}\.md$/;
const DOT_SEGMENT_PATTERN = /(?:^|\/)\.\.?(?:\/|$)/;

/** A seat run's mailbox id (`apps/convex/functions/noteMail.ts`). */
const MAILBOX_PATTERN = /^mb_[a-z0-9]{8,32}$/;
/** The most asks one seat run answers (`seatRunGrants.ts` `MAX_SEAT_ASKS`). */
const MAX_SEAT_ASKS = 20;
const SEAT_RUN_SCOPES = new Set(["context:read", "context:write"]);

/**
 * `{ seatRun }` from a seat run's bounded token (`apps/convex/functions/lib/controlPlane/seatRunGrants.ts`, SUPA-254),
 * `{}` when it has none. Honoured only bounded: the texting client, one shared workspace that is the session's default,
 * read below owner with no granted names, and no scope beyond read and write. Anything wider is an auth failure, never
 * a session with the mark dropped, so a seat run never runs on an unbounded token.
 */
function seatRunField(seatRun, { clientId, scopes, reach, setup, defaultWorkspaceId }, fail) {
  if (seatRun === undefined || seatRun === null) return {};
  if (typeof seatRun !== "object" || Array.isArray(seatRun) || clientId !== TEXTS_CLIENT) throw fail();
  const { workspaceId, path, mailboxId, asks } = seatRun;
  if (typeof workspaceId !== "string" || workspaceId === "" || typeof path !== "string" || path === "" || path.length > 1024) throw fail();
  if (typeof mailboxId !== "string" || !MAILBOX_PATTERN.test(mailboxId)) throw fail();
  if (!Array.isArray(asks) || asks.length === 0 || asks.length > MAX_SEAT_ASKS) throw fail();
  const kept = asks.map((ask) => {
    if (ask === null || typeof ask !== "object" || typeof ask.at !== "string" || typeof ask.from !== "string") throw fail();
    if (ask.at === "" || ask.at.length > 40 || ask.from === "" || ask.from.length > 64) throw fail();
    // The member whose line it is, and how many follow-ups it has had, so a follow-up checks and counts the same ask.
    const writer = typeof ask.writer === "string" && ask.writer !== "" && ask.writer.length <= 64 ? { writer: ask.writer } : {};
    const attempt = Number.isInteger(ask.attempt) && ask.attempt > 0 ? { attempt: Math.min(ask.attempt, 3) } : {};
    return Object.freeze({ at: ask.at, from: ask.from, ...writer, ...attempt });
  });
  if (scopes.some((scope) => !SEAT_RUN_SCOPES.has(scope))) throw fail();
  if (setup !== undefined || reach.length !== 1 || defaultWorkspaceId !== workspaceId) throw fail();
  const [only] = reach;
  if (only.workspaceId !== workspaceId || only.kind !== "shared" || only.role === "owner" || only.grantedNames.length > 0) throw fail();
  if (only.homeOnly === true || only.askerOwn === true || only.people !== undefined || only.chatHome !== undefined) throw fail();
  const person = Array.isArray(seatRun.person) ? seatRun.person.filter((name) => typeof name === "string" && name !== "" && name.length <= 64).map((name) => name.replace(/^@+/, "").toLowerCase()) : [];
  return { seatRun: Object.freeze({ workspaceId, path, mailboxId, asks: Object.freeze(kept), ...(person.length > 0 ? { person: Object.freeze(person) } : {}) }) };
}

/** `{ helper }` from a session's helper field, `{}` when it has none; throws `fail()` on a malformed one. */
function helperField(helper, fail) {
  if (helper === undefined || helper === null) return {};
  if (typeof helper !== "object" || Array.isArray(helper)) throw fail();
  const { helperId, workspaceId, bot, botName, name, mail, note } = helper;
  const shown = (value, max) => typeof value === "string" && value.trim() !== "" && value.length <= max && !/[\r\n]/.test(value);
  if (typeof helperId !== "string" || !HELPER_ID_PATTERN.test(helperId)) throw fail();
  if (typeof workspaceId !== "string" || workspaceId === "") throw fail();
  if (typeof bot !== "string" || !MAIL_NAME_PATTERN.test(bot) || typeof mail !== "string" || !MAIL_NAME_PATTERN.test(mail)) throw fail();
  if (!shown(botName, 60) || !shown(name, 40) || typeof note !== "string" || !HELPER_NOTE_PATTERN.test(note) || DOT_SEGMENT_PATTERN.test(note)) throw fail();
  return { helper: Object.freeze({ helperId, workspaceId, bot, botName: botName.trim(), name: name.trim(), mail, note }) };
}

const ROOM_ROLES = new Set(["member", "editor", "owner"]);
/** Most people a group chat's row may carry; a chat is far smaller. */
const MAX_ROOM_PEOPLE = 64;

/**
 * A row's people under rule A, checked: each a user id, a role, a tier (`private` only for an owner) and the names they
 * hold there (`@`-less, as `grantedNames`). An empty list is malformed: a room with nobody in it judges nothing.
 */
export function roomPeopleOf(raw, fail) {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_ROOM_PEOPLE) throw fail();
  return raw.map((person) => {
    if (!person || typeof person !== "object") throw fail();
    const { userId, role, tier, grantedNames } = person;
    if (typeof userId !== "string" || userId === "") throw fail();
    if (!ROOM_ROLES.has(role)) throw fail();
    if (tier !== "private" && tier !== "team") throw fail();
    if (tier === "private" && role !== "owner") throw fail();
    if (!Array.isArray(grantedNames) || grantedNames.some((name) => typeof name !== "string")) throw fail();
    const names = grantedNames.map((name) => {
      const normalized = name.trim().replace(/^@/, "").toLowerCase();
      if (!/^[a-z0-9][a-z0-9-]{1,64}$/.test(normalized) && !ROW_NAME_PATTERN.test(normalized)) throw fail();
      return normalized;
    });
    return { userId, role, tier, grantedNames: names };
  });
}

/**
 * Who a chat's shared row is read for where it carries no `people` (a chat with a guest): account ids and the
 * role each held as it was put, which the workspace is asked about as it is opened (`store/heldNames.js`). They judge no
 * note, they only have to be members still, at no lower a place.
 */
function roomReadersOf(raw, fail) {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_ROOM_PEOPLE) throw fail();
  return raw.map((reader) => {
    if (typeof reader?.userId !== "string" || reader.userId === "" || !ROOM_ROLES.has(reader.role)) throw fail();
    return { userId: reader.userId, role: reader.role };
  });
}

/** Longest display name a room row carries (`textGroupReach.ts` `MAX_ROOM_NAME`). */
const MAX_ROOM_NAME = 80;

/**
 * A shared row's `roomRoles` and `askerRole` under rule A, checked: each a display name (never an address, so no `@`)
 * and a role, for Tex's RIGHT NOW line (`texContract` `turnSession`). Malformed is an auth failure, as `people` is.
 */
export function roomRolesOf(entry, fail) {
  const out = {};
  if (entry.roomRoles !== undefined) {
    if (!Array.isArray(entry.roomRoles) || entry.roomRoles.length > MAX_ROOM_PEOPLE) throw fail();
    out.roomRoles = entry.roomRoles.map((row) => {
      const person = typeof row?.person === "string" ? row.person.trim() : "";
      if (person === "" || person.length > MAX_ROOM_NAME || person.includes("@") || !ROOM_ROLES.has(row?.role)) throw fail();
      return { person, role: row.role };
    });
  }
  if (entry.askerRole !== undefined) {
    if (!ROOM_ROLES.has(entry.askerRole)) throw fail();
    out.askerRole = entry.askerRole;
  }
  return out;
}

/**
 * Reject a session payload that is not the documented shape.
 *
 * A malformed payload is treated as an auth failure rather than coerced. The
 * coercion path is where cross-tenant bugs live: an `undefined` workspaceId
 * that becomes `"undefined"` and matches some other row, a `scopes` that is a
 * string and whose `.includes("context:write")` is accidentally true.
 */
export function normalizeSession(raw) {
  const fail = () =>
    new SessionRefusal(401, "invalid_token", "The access token is invalid or expired.");
  if (!raw || typeof raw !== "object") throw fail();
  const { grantId, clientId, actorUserId, scopes, workspaces, defaultWorkspaceId } = raw;
  if (typeof grantId !== "string" || !grantId) throw fail();
  if (typeof clientId !== "string" || !clientId) throw fail();
  if (typeof actorUserId !== "string" || !actorUserId) throw fail();
  if (!Array.isArray(scopes) || scopes.some((s) => typeof s !== "string")) throw fail();
  if (!Array.isArray(workspaces) || workspaces.length === 0) throw fail();
  const normalized = workspaces.map((entry) => {
    if (!entry || typeof entry !== "object") throw fail();
    if (typeof entry.workspaceId !== "string" || !entry.workspaceId) throw fail();
    if (typeof entry.role !== "string" || !entry.role) throw fail();
    const kind = entry.kind === "shared" ? "shared" : "personal";
    const slug = typeof entry.slug === "string" ? entry.slug.toLowerCase() : null;
    const rawGrantedNames = entry.grantedNames;
    if (
      rawGrantedNames !== undefined &&
      (!Array.isArray(rawGrantedNames) || rawGrantedNames.some((name) => typeof name !== "string"))
    ) {
      throw fail();
    }
    const grantedNames = (rawGrantedNames || []).map((name) => {
      // Convex returns the stored name without `@`; accepting the decorated
      // form here keeps this boundary compatible with older gateway fixtures,
      // while the set consumed by privacy always has the exact `@name` form.
      const normalizedName = name.trim().replace(/^@/, "").toLowerCase();
      if (!/^[a-z0-9][a-z0-9-]{1,64}$/.test(normalizedName) && !ROW_NAME_PATTERN.test(normalizedName)) throw fail();
      return normalizedName;
    });
    // A chat's home in the pin (`liveGrants.ts`): only on the setup row, and only a folder beneath the homes.
    // A home-only chat's grant (`liveGrants.ts`, `lib/textGroupHomeOnly.ts`) reaches its home as its one addressable row, so the
    // row carries the home too. Honoured for the group client alone, as the setup row's is.
    const homeOnly = entry.homeOnly === true && clientId === TEXTS_GROUP_CLIENT;
    const chatHome =
      (entry.setupOnly === true || homeOnly) && typeof entry.chatHome === "string" && CHAT_HOME_PATTERN.test(entry.chatHome) ? entry.chatHome : null;
    // A changed username's former names (`apps/convex/functions/lib/usernameChange.ts`): still this workspace's own, so
    // `context: "@old"` reaches it (`session.js` `sessionForContext`). Malformed is an auth failure, like the rest.
    if (entry.aliases !== undefined && (!Array.isArray(entry.aliases) || entry.aliases.length > MAX_ALIASES || entry.aliases.some((name) => typeof name !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(name.toLowerCase())))) {
      throw fail();
    }
    const aliases = [...new Set((entry.aliases ?? []).map((name) => name.toLowerCase()))].filter((name) => name !== slug);
    // A group asker's own personal workspace, on their own ask (`apps/convex/functions/lib/textGroupReach.ts`
    // `askerOwnPersonal`): it opens none of its notes to the chat (`session.js` `askerOwnNames`). Honoured for the group client
    // alone, on a personal row never held as its owner, so it never reads as the person themselves.
    const askerOwn = entry.askerOwn === true && clientId === TEXTS_GROUP_CLIENT && kind === "personal" && entry.role !== "owner";
    // Rule A (flag `tex.group-rule-a`, `apps/convex/functions/lib/textGroupReach.ts` `RoomPerson`): each person in a group
    // chat as they stand in this workspace. Honoured for the group client alone; malformed is an auth failure.
    // Only a shared row or the asker's own personal one (read only, `askerOwn`) is ever judged by a room.
    const people = clientId === TEXTS_GROUP_CLIENT && entry.people !== undefined && (kind === "shared" || askerOwn) ? roomPeopleOf(entry.people, fail) : null;
    const readers = clientId === TEXTS_GROUP_CLIENT && entry.readers !== undefined && kind === "shared" && people === null ? roomReadersOf(entry.readers, fail) : null;
    const roles = people !== null && kind === "shared" ? roomRolesOf(entry, fail) : {};
    return { workspaceId: entry.workspaceId, slug, ...(aliases.length > 0 ? { aliases } : {}), role: entry.role, kind, ...(entry.hosting === "local" ? { hosting: "local" } : {}), grantedNames, setupOnly: entry.setupOnly === true, ...(homeOnly ? { homeOnly: true } : {}), ...(chatHome ? { chatHome } : {}), ...(askerOwn ? { askerOwn: true } : {}), ...(people !== null ? { people } : {}), ...(readers !== null ? { readers } : {}), ...roles };
  });
  if (typeof defaultWorkspaceId !== "string" || !defaultWorkspaceId) throw fail();
  // A group chat's grant carries the pin marked setup-only (`liveGrants.ts`):
  // kept apart from the set a tool or a URL may address, and honoured for no
  // other client. Only `sessionForSetup` opens it.
  const reach = normalized.filter((entry) => !entry.setupOnly).map(({ setupOnly, ...entry }) => entry);
  // A home-only grant's one row is its setup too: the home door (`session.js` `sessionForChatHome`) reads the chat's names from it.
  const setup = clientId === TEXTS_GROUP_CLIENT ? normalized.find((entry) => entry.setupOnly || entry.homeOnly === true) : undefined;
  if (reach.length === 0) throw fail();
  // The chat whose Tex notes this turn may reach: from the grant alone (`liveGrants.ts` `texChatIdOf`), and only under the
  // group client. Anything else, or a malformed key, is no chat at all, so the turn reaches no chat's object.
  const texChatId = clientId === TEXTS_GROUP_CLIENT && typeof raw.texChatId === "string" && CHAT_KEY_PATTERN.test(raw.texChatId) ? raw.texChatId : null;
  return {
    grantId,
    clientId,
    actorUserId,
    scopes,
    workspaces: reach,
    setupReach: setup === undefined ? null : (({ setupOnly, ...entry }) => entry)(setup),
    defaultWorkspaceId,
    ...(texChatId === null ? {} : { texChatId }),
    // The account whose own tag this turn is (`session.ts` `texTaggerId`): only beside a chat, never on its own.
    ...(texChatId !== null && typeof raw.texTaggerId === "string" && raw.texTaggerId !== "" ? { texTaggerId: raw.texTaggerId } : {}),
    // That tagger is staff (`session.ts` `texTaggerStaff`): only beside the tagger, so Tex's "staff" flags reach their group turn.
    ...(texChatId !== null && typeof raw.texTaggerId === "string" && raw.texTaggerId !== "" && raw.texTaggerStaff === true ? { texTaggerStaff: true } : {}),
    expiresAt: typeof raw.expiresAt === "number" ? raw.expiresAt : undefined,
    // A bot's helper's token (`apps/convex/.../helperGrants.ts`): names and paths only, and only whole. It acts as the
    // bot's grant; this says who to sign and show it as ("Claude via Grok Bot"). A malformed one is refused.
    ...helperField(raw.helper, fail),
    // A seat run's bounded token (SUPA-254): only bounded, or refused (`seatRunField`; `tools/seatRun.js`).
    ...seatRunField(raw.seatRun, { clientId, scopes, reach, setup, defaultWorkspaceId }, fail),
    // Optional for the reason `clientName` is: it decides nothing, it only
    // chooses which tool news `orient` shows. A control plane older than the
    // field omits it, and the news is then left out rather than guessed.
    toolsListedAt: Number.isFinite(raw.toolsListedAt) ? raw.toolsListedAt : null,
    /*
      Optional, and unvalidated beyond its type: it is the name the client
      asserted at registration, it decides nothing, and a control plane older
      than the field simply omits it. Every other field here throws on a
      surprise because every other field decides something.
    */
    clientName: typeof raw.clientName === "string" && raw.clientName ? raw.clientName : null,
    /*
      The control plane's word that the registered client behind this grant is
      the desktop shell allowed to host a local workspace (`isDesktopShellClient`
      in `apps/convex/functions/lib/machineGrant.ts`: the shell's software id
      or name and only loopback redirects). Only `true` counts; absent, false
      or anything else leaves it off, and the device-workspace host endpoints
      refuse such a session — so an older control plane fails closed.
    */
    ...(raw.clientDesktopShell === true ? { clientDesktopShell: true } : {}),
    // The acting person's feature flags (`flags.js`). It turns code on and never widens what anyone may see, so an odd
    // value is dropped to none rather than refused: off is the answer for anything unsure.
    flags: flagsOf(raw.flags),
    // The control plane's word that this person is Tex's staging test account (`apps/convex/.../gatewayRoutes/sessions.ts`):
    // only `true` counts. Read by the staging doors alone (`http/stagingPersona.js`), which refuse a session without it.
    ...(raw.texLivePersona === true ? { texLivePersona: true } : {}),
    // And its word that this group chat is staging Tex's simulated chat, as that chat's own home (`gatewayRoutes/sessions.ts`):
    // only beside a chat, and only whole. Read by `GatewayStaging` alone (`http/stagingGroup.js`), which admits a group
    // grant reaching that one home and refuses one without it.
    ...(texChatId !== null && stagingChatOf(raw.texStagingChat) !== null ? { texStagingChat: stagingChatOf(raw.texStagingChat) } : {}),
    // And its word that this is a named staging developer's Lab group grant, as that chat's own home (Dev, 2026-12-14):
    // only beside a chat, and only whole. Read by `TexMcpStaging` alone (`http/stagingGroup.js` `stagingLabGroupCheckFailed`).
    ...(texChatId !== null && stagingChatOf(raw.texLabChat) !== null ? { texLabChat: stagingChatOf(raw.texLabChat) } : {}),
    // Who is texting, as their person object keeps it (`personTexting.js`): only on a text's session, and only an
    // object. It decides nothing; it is what Tex is told about them (`agent/identity.js`).
    ...(clientId === TEXTS_CLIENT && raw.texterIdentity !== null && typeof raw.texterIdentity === "object" && !Array.isArray(raw.texterIdentity) ? { texterIdentity: raw.texterIdentity } : {}),
  };
}

/** The staging-only chat's home, `{ workspaceId, chatHome }`, frozen; anything else is null. */
function stagingChatOf(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const { workspaceId, chatHome } = value;
  if (typeof workspaceId !== "string" || workspaceId === "" || typeof chatHome !== "string" || !CHAT_HOME_PATTERN.test(chatHome)) return null;
  return Object.freeze({ workspaceId, chatHome });
}

/** A well-formed list of flag ids, or none. */
function flagsOf(value) {
  if (!Array.isArray(value) || value.length > MAX_PERSON_FLAGS) return [];
  return value.every((id) => typeof id === "string" && FLAG_ID_PATTERN.test(id)) ? [...new Set(value)] : [];
}

/**
 * Pick the workspace this request addresses.
 *
 * With no slug, the grant's default. With a slug, the covered workspace of that
 * name — and **403 with no detail** otherwise. "You have no grant for that
 * workspace" and "no such workspace" must be the same answer, or the path
 * becomes an existence oracle for every name in a global namespace: type slugs
 * until one answers differently and you have enumerated the customer list.
 */
