/**
 * Per-request tenancy: who is calling, which context they selected, and the
 * store that reaches that context's bucket and no other.
 *
 * There is exactly one way into this gateway: an OAuth access token, resolved
 * through the control plane, on every single request. No static shared secret,
 * no environment token, no fallback binding. That is not a hardening measure
 * bolted on afterwards — it is the reason this file exists, and the reason
 * `resolveScope` (three env-var tokens compared against a header) is gone.
 *
 * ## No cross-request credential cache. None.
 *
 * A Worker isolate is reused across requests, and across *tenants*. A module-
 * level `Map` of workspaceId → decrypted secret is one wrong cache key — one
 * stale entry, one id-confusion bug — away from signing tenant A's request with
 * tenant B's credential, and that failure is silent and total. So the storage
 * binding is fetched from the control plane on every request and lives only in
 * the store built for that request.
 *
 * The price is real and is stated rather than optimised away: two sequential
 * control-plane round trips before any bucket I/O (session, then binding — the
 * second needs the workspace id from the first). Same-region Convex, that is
 * roughly 20–60ms added to every MCP call. If that ever has to come down, the
 * two operations can be collapsed into one round trip, or a cache can be added
 * whose lifetime is a single request. A cache that outlives one request is a
 * cross-tenant leak waiting for a bad day; do not add one. The one exception,
 * decided by the owner on 2026-11-29, is Tex's own door, for Tex's clients only:
 * the session (never a binding or a credential) a minute per token hash, its
 * attacks tested (`http/texDoorSessions.js`). The second, approved by Sayo on
 * 2026-12-02 on Architect's conditions, is `/mcp`'s own copy of the same cache:
 * the session alone, ten seconds per token hash, every client, revocation
 * tested (`http/mcpSessions.js`). The binding is still opened per request.
 *
 * ## The credential needs the *user's* token, not just ours
 *
 * The gateway cannot fetch a storage credential by naming a workspace. It
 * forwards the caller's own access token, and the control plane derives the
 * workspace from the grant *that* token resolves to. The gateway secret proves
 * "this is the gateway"; the user's token proves "somebody authorized this
 * context and is connecting right now". Either one alone opens nothing, so a
 * compromised gateway cannot enumerate the customer base — it can only see what
 * is actively flowing through it. The full reasoning is in `controlPlane.js`;
 * it is the single most important property in this file's neighbourhood.
 */

import { SCOPE_HOST, keptToOne } from "./hostScope.js";
import { carryOpened } from "./store/openedHere.js";
import { StorageUnavailable } from "./store/factory.js";
import { ControlPlaneError } from "./controlPlane.js";
import { RESERVED_FIRST_SEGMENTS, SLUG_PATTERN } from "./workspacePath.js";
import { ROW_NAME_PATTERN } from "./privacy/rowAccess.js";
import { SessionRefusal, normalizeSession } from "./sessionPayload.js";
import { ownFolderName, READS_AS_CHAT, READS_AS_GUEST } from "./privacy/engine.js";
import { botOfClient, helperOfClient } from "./botRunner/runClient.js";
import { PINNED_CONTEXT_NAME } from "./orient/globalNote.js";
import { SCOPE_READ, SCOPE_WRITE, SCOPE_CAPTURE, SCOPE_PRIVATE, hasScope } from "../../../packages/shared/src/texContract/scopes.cjs";
import { effectiveScopes, reachForRole, visibilityTierForGrant } from "../../../packages/shared/src/texContract/scopeClamp.cjs";

/**
 * Re-exported so every caller keeps importing it from here.
 *
 * It lives in `store/factory.js` because that is where storage now decides it
 * cannot serve a request — this file only decides who is calling.
 */
export { StorageUnavailable };
export { SessionRefusal };

/**
 * The workspace-path selector lives in `workspacePath.js`; re-exported here so
 * every caller that imports it from the session module keeps working.
 */
export { decodePathSegment, splitWorkspacePath } from "./workspacePath.js";
export { storeForOpenedBinding, storeForSession } from "./sessionStore.js";

/** The scopes and `hasScope` are one copy in `packages/shared/src/texContract/scopes.cjs`. */
export { SCOPE_READ, SCOPE_WRITE, SCOPE_CAPTURE, SCOPE_PRIVATE, hasScope };
/**
 * The role clamp (`visibilityTierForGrant`, `effectiveScopes`, `reachForRole`) is one copy in
 * `packages/shared/src/texContract/scopeClamp.cjs`, which orientation's description reads too; every request here is
 * clamped by it.
 */
export { visibilityTierForGrant, reachForRole };

/**
 * Everything a client may ask for, and everything both discovery documents
 * advertise.
 *
 * `oauth.js` imports this rather than keeping a second literal. It had one, and
 * two lists of the same thing is how a server ends up advertising a scope its
 * authorization endpoint then rejects — a client that follows discovery
 * faithfully is the one that breaks.
 */
export const SUPPORTED_SCOPES = [SCOPE_READ, SCOPE_WRITE, SCOPE_CAPTURE, SCOPE_PRIVATE];

/** What `/oauth/authorize` and `/oauth/token` take, advertised or not. */
export const ASKABLE_SCOPES = [...SUPPORTED_SCOPES, SCOPE_HOST];

/**
 * May this connection take part in a form — submit, edit its own answer, vote?
 *
 * **This is the one write a `member` can make, and it is deliberately not a
 * scope the role clamp can grant.** `effectiveScopes` drops `context:write`
 * for every role below editor, which is right for note writing and is exactly
 * what makes a view-only workspace useless for collecting a bug report. So the
 * *role* clamp is relaxed here and the *grant* is not:
 *
 *  - the grant must itself have asked for write, so a client its person
 *    deliberately connected read-only stays read-only — submitting a form
 *    changes a file in their bucket, and "read-only" has to mean that;
 *  - `context:capture` is not enough. Capture reaches `0-inbox` and nothing
 *    else, and a form response is a write to a path an editor chose.
 *
 * What the relaxation cannot do is decide *which* form: that is the block's
 * own `submit` policy, read from the note at call time, and the role is
 * compared against it there. This answers only "may this connection use the
 * form tools at all", which is why it is a boolean and not a scope.
 */
export function participatesInForms(session) {
  const granted = new Set(session?.grantScopes || session?.scopes || []);
  if (!granted.has(SCOPE_WRITE)) return false;
  return typeof session?.role === "string" && session.role !== "";
}

/* ------------------------------ token intake ------------------------------ */

export function bearerToken(request) {
  const header = request.headers.get("Authorization") || "";
  if (!/^Bearer /i.test(header)) return null;
  const token = header.slice(7).trim();
  return token || null;
}

/* --------------------------- session resolution --------------------------- */

/**
 * Resolve a bearer token and an optional slug into the session that will serve
 * this one request.
 *
 * Returns `{ workspaceId, scope, actorUserId, actorClientId, scopes, ... }`.
 * Throws `SessionRefusal` for everything else — there is no third outcome, and
 * in particular no "carry on with a default". `transport` says how the token
 * came (`http/presentedToken.js`) and changes nothing about the answer. `ownFolder` is `sessionFromPayload`'s.
 */
export async function resolveSession(token, slug, controlPlane, transport = null, options = {}) {
  if (!token) {
    throw new SessionRefusal(401, "invalid_token", "An OAuth access token is required.");
  }
  // A token shape check before the network call: a 3-character token is not a
  // near miss, and hashing it would still cost a round trip.
  if (token.length < 20 || token.length > 4096) {
    throw new SessionRefusal(401, "invalid_token", "The access token is invalid or expired.");
  }

  let resolved;
  try {
    resolved = await controlPlane.resolveSession(token, transport);
  } catch (error) {
    if (error instanceof ControlPlaneError) {
      // The control plane is unreachable, misconfigured, or answering something
      // this gateway does not understand. Every one of those is a refusal.
      // There is nothing to fall back *to* — and if there were, falling back
      // would mean serving one tenant's request out of another tenant's store.
      // `unverified` is for a door that is open without a sign-in too, and must not call an outage a bad one.
      throw Object.assign(new SessionRefusal(401, "invalid_token", "The access token could not be verified."), { unverified: true });
    }
    throw error;
  }

  // Byte-identical refusal for "no such token", "revoked grant", "expired
  // token", and "the user was removed from the workspace". A caller learns
  // that their token does not work and nothing else.
  if (resolved === null) {
    throw new SessionRefusal(401, "invalid_token", "The access token is invalid or expired.");
  }
  return sessionFromPayload(resolved, slug, token, options);
}

/**
 * The session for a control plane's answer about a token (`resolveSession`'s second half): the payload checked, the
 * workspace selected and clamped, the token carried non-enumerable. Also how a Lab test chat serves its turn on a
 * chat's grant read without its token (`labSandbox/harness.js`), with the caller's token carried instead.
 *
 * `ownFolder` lets a bot's own run hold its own folder's name (`ownFolderNames`). Only the agents' door (`/mcp`, Tex's)
 * and the start of a run ask for it. The app's routes and sockets take any grant, a run's included, and write to a note
 * its caller can see, so a session there never holds it.
 */
export function sessionFromPayload(resolved, slug, token, options = {}) {
  const normalized = normalizeSession(resolved);
  // Refused at every other door exactly as a token that does not work, so it reads and writes nothing there.
  const hosts = normalized.scopes.includes(SCOPE_HOST);
  if (hosts && options.hosting !== true) {
    throw new SessionRefusal(401, "invalid_token", "The access token is invalid or expired.");
  }
  const session = hosts ? keptToOne(normalized) : normalized;
  // A seat run's bounded token (SUPA-254, `tools/seatRun.js`) is honoured only where its caller says it may be: Tex's
  // door and `/tex/mail-run`. Everywhere else it is refused exactly as a token that does not work.
  if (session.seatRun !== undefined && options.seatRun !== true) {
    throw new SessionRefusal(401, "invalid_token", "The access token is invalid or expired.");
  }

  if (typeof session.expiresAt === "number" && session.expiresAt <= Date.now()) {
    throw new SessionRefusal(401, "invalid_token", "The access token is invalid or expired.");
  }

  const workspace = selectWorkspace(session, slug);
  // Clamp once, then read the tier off the clamped set. Deriving the tier from
  // the raw grant instead would give private-tier to a scope the clamp had just
  // removed — two answers to one question, which is the shape of every
  // privilege bug in this neighbourhood.
  const room = roomReading(workspace, session.actorUserId, session.scopes);
  const scopes = room?.scopes ?? effectiveScopes(session.scopes, workspace.role);
  const grantedGroups = room?.grantedGroups ?? (workspace.askerOwn === true ? askerOwnNames() : grantedGroupsOf(workspace.grantedNames));
  // A bot's own run reads its own folder where it is private, in its person's personal workspace alone.
  if (options.ownFolder === true && (room === null || room === undefined)) for (const name of ownFolderNames(session, workspace)) grantedGroups.add(name);
  const resolvedSession = {
    grantId: session.grantId,
    workspaceId: workspace.workspaceId,
    workspaceSlug: workspace.slug,
    workspaceKind: workspace.kind,
    role: room?.role ?? workspace.role,
    scope: room?.scope ?? visibilityTierForGrant(scopes, workspace.role),
    actorUserId: session.actorUserId,
    actorClientId: session.clientId,
    /*
      Display text, not identity. The activity file is a document a person
      opens, and "@sayo's Claude" is the sentence it has to be able to write;
      every authorization decision reads `actorClientId`, which the control
      plane issued, and never this, which the client asserted at registration.
      Absent on a connection the control plane has no client row for.
    */
    actorClientName:
      typeof session.clientName === "string" && session.clientName ? session.clientName : null,
    // The control plane's word that this grant's registered client is the
    // desktop shell that may host a local workspace (`sessionPayload.js`).
    // Only `true` counts; absent everywhere else.
    ...(session.clientDesktopShell === true ? { clientDesktopShell: true } : {}),
    scopes,
    grantedGroups,
    chatNames: room !== null ? null : chatNamesOf(workspace.grantedNames),
    // Rule A: the room this session reads as (`roomReading`), for `view_only` and `askerCanOpen` (`tools/roomRefusal.js`).
    room: roomFactsOf(room),
    /**
     * The grant's own scopes, before this workspace's role clamped them, and
     * the set of contexts this connection may address.
     *
     * Both are here so `sessionForContext` can answer for a *different* covered
     * context without a second round trip. `grantScopes` is deliberately not
     * `scopes`: re-clamping an already-clamped set intersects two roles, so a
     * `member` in the context they connected to would lose write in a context
     * they own — a quiet under-grant that reads as a bug in the wrong place.
     * Neither is a credential; both are ids, slugs and roles.
     */
    grantScopes: session.scopes,
    workspaces: session.workspaces,
    // Where Tex's setup is read on a group chat's turn, and nothing else (`sessionForSetup`).
    setupReach: session.setupReach,
    // The group chat whose Tex notes this turn may reach, from the grant (`sessionStore.js`); absent for every other turn.
    texChatId: session.texChatId,
    ...(typeof session.texTaggerId === "string" ? { texTaggerId: session.texTaggerId } : {}),
    ...(typeof session.texTaggerId === "string" && session.texTaggerStaff === true ? { texTaggerStaff: true } : {}),
    // A bot's helper (`sessionPayload.js`): who to sign and show it as. It acts as the bot's grant in every other way.
    ...(session.helper !== undefined ? { helper: session.helper } : {}),
    // A seat run's bounded token (`sessionPayload.js` `seatRunField`): every tool and action it may not make is refused (`tools/seatRun.js`).
    ...(session.seatRun !== undefined ? { seatRun: session.seatRun } : {}),
    expiresAt: session.expiresAt,
    // When this client last fetched our tool list; `orient` names what
    // changed since (`tools/news.js`). A time, and nothing about the tools.
    toolsListedAt: session.toolsListedAt,
    // A text's session from the person object carries who is texting (`sessionPayload.js`); absent everywhere else.
    ...(session.texterIdentity !== undefined ? { texterIdentity: session.texterIdentity } : {}),
    // The acting person's feature flags, read by `flagOn` (`flags.js`). Until 2026-11-24 they stopped at the payload
    // and never reached the session, so a gateway check of a flag was always off; `noteWriteRoute.test.mjs` fails
    // ("a save over a note…") if they stop here again.
    flags: session.flags,
    // Tex's staging test account, in the control plane's word (`sessionPayload.js`); the staging doors need it.
    ...(session.texLivePersona === true ? { texLivePersona: true } : {}),
    // And its word that this group chat is staging-only (`sessionPayload.js`); `GatewayStaging` needs it for a group grant.
    ...(session.texStagingChat !== undefined ? { texStagingChat: session.texStagingChat } : {}),
    // And its word that this is a named staging developer's Lab group grant (`sessionPayload.js`); `TexMcpStaging` needs it.
    ...(session.texLabChat !== undefined ? { texLabChat: session.texLabChat } : {}),
  };

  /**
   * The caller's raw access token rides along, because the control plane
   * requires it as the *second* proof before it will open a storage credential:
   * the gateway secret says "this is the gateway", and this says "a real person
   * authorized this workspace and their grant is live right now". Neither alone
   * opens anything.
   *
   * Non-enumerable on purpose. `JSON.stringify(session)`, `{...session}`, and
   * `Object.entries` all skip it, so the single most likely way for a bearer
   * token to reach a log line — someone logging the session object — cannot
   * happen by accident.
   */
  Object.defineProperty(resolvedSession, "accessToken", {
    value: token,
    enumerable: false,
    writable: false,
  });
  // A store open answered beside this session (`store/openedHere.js`), used only for the workspace and person it names.
  carryOpened(resolved, resolvedSession);
  return resolvedSession;
}

/**
 * The same connection, addressed at another context it covers.
 *
 * **This is the whole of cross-context reach, and it is one function on
 * purpose.** A grant now covers every context its person is a live member of
 * (see `resolveGrantByAccessToken`), so a client connected once can act in a
 * workspace shared with its owner — which is what was asked for. What must not
 * follow is authority travelling with it, so every clamp `resolveSession`
 * applies to the default context is applied here to the addressed one, from the
 * grant's own scopes and the *target's* role:
 *
 *  - `effectiveScopes` intersects the grant with what that role can back up, so
 *    a `member` reaches somebody's workspace read-only however wide the grant;
 *  - `visibilityTierForGrant` reads the tier off the clamped set, so anybody
 *    who is not that context's owner sees `team` and no private note.
 *
 * A name outside the covered set is refused with a 403 that says nothing —
 * the same refusal `selectWorkspace` gives the URL form, for the same reason:
 * "you cannot reach that" and "there is no such name" must be one answer, or
 * the argument becomes an existence oracle over a global namespace.
 *
 * The access token is re-attached rather than spread: it is non-enumerable on
 * the session it came from, so `{ ...session }` silently drops it and every
 * cross-context call would fail at `storeForSession` with "no proof of
 * authorization" — fail-closed, and completely.
 */
export function sessionForContext(session, name) {
  const wanted = normalizeContextName(name);
  const refuse = () =>
    new SessionRefusal(403, "insufficient_scope", "This connection has no access to that context.");
  if (wanted === null) throw refuse();

  const covered = (session?.workspaces || []).find((entry) => answersTo(entry, wanted));
  if (!covered) throw refuse();
  if (covered.workspaceId === session.workspaceId) return session;

  const room = roomReading(covered, session.actorUserId, session.grantScopes);
  const scopes = room?.scopes ?? effectiveScopes(session.grantScopes, covered.role);
  const sibling = {
    ...session,
    workspaceId: covered.workspaceId,
    workspaceSlug: covered.slug,
    workspaceKind: covered.kind,
    role: room?.role ?? covered.role,
    scope: room?.scope ?? visibilityTierForGrant(scopes, covered.role),
    // Whether it is the group asker's own, for the tools that act as their own account (`tools/ownAccountTarget.js`).
    ...(covered.askerOwn === true ? { askerOwn: true } : {}),
    scopes,
    // A group asker's own personal workspace opens none of its notes to the chat (`askerOwnNames`).
    grantedGroups: room?.grantedGroups ?? (covered.askerOwn === true ? askerOwnNames() : grantedGroupsOf(covered.grantedNames)),
    chatNames: room !== null || covered.askerOwn === true ? null : chatNamesOf(covered.grantedNames),
    // Always set, so a sibling never keeps another workspace's room.
    room: roomFactsOf(room),
  };
  Object.defineProperty(sibling, "accessToken", {
    value: session.accessToken,
    enumerable: false,
    writable: false,
  });
  return sibling;
}

/**
 * The clients that are Tex (its texted turns, group chats, routines and its own jobs), each of which reads its setup
 * in the pin through `sessionForSetup`. Mirrors `apps/convex/functions/lib/texSetupRead.ts` `TEX_SETUP_CLIENTS`, which
 * the control plane checks again before it opens anything.
 */
export const TEX_SETUP_CLIENTS = new Set([
  "context_texts",
  "context_texts_group",
  "context_routines",
  "context_heartbeat",
  "context_housekeeping",
  "context_dreams",
]);

/**
 * A Tex turn's session, addressed at the pin only to read Tex's setup (`agent/production.js`), or `null` for every
 * other client, and where the grant reaches no pin.
 *
 * Every Tex turn runs on `ai/production/` (owner, 2026-11-02: "peoples tex should always have access to the
 * production note"), whoever the person is: a member of the pin, a pin reader (read as a guest, who sees no staff
 * note), or a group chat (whose setup row is read as the chat). So this is not the person's own reach there. It asks
 * the control plane for the pin with `setupRead` (`sessionStore.js`), which answers only a Tex client's token and the
 * pin, with a member's rules narrowed to `ai/production/` and `ai/agents/` (`texSetupRead.ts`): everything else there
 * is private to it. Read-only whatever the grant holds, at `team` with no names, and never reached through
 * `sessionForContext`: no tool argument and no URL can name it.
 */
export function sessionForSetup(session) {
  if (!TEX_SETUP_CLIENTS.has(session?.actorClientId)) return null;
  // A door's own session (this one, or a chat's home door) opens no further door.
  if (session.setupRead === true || typeof session.chatHome === "string") return null;
  const pin =
    session.setupReach && typeof session.setupReach.workspaceId === "string"
      ? session.setupReach
      : (session.workspaces || []).find((entry) => `@${entry.slug}` === PINNED_CONTEXT_NAME && typeof entry.workspaceId === "string");
  if (!pin) return null;
  if (!(session.grantScopes || []).includes(SCOPE_READ)) return null;
  const sibling = {
    ...session,
    workspaceId: pin.workspaceId,
    workspaceSlug: pin.slug,
    workspaceKind: pin.kind,
    role: "member",
    scope: "team",
    scopes: [SCOPE_READ],
    grantedGroups: new Set(),
    // Never a chat's names: the setup read's own rules judge it, as a member reading at `team` with none.
    chatNames: null,
    room: null,
    setupReach: null,
    // Asked of the control plane as Tex's setup read, never as the person's reach (`sessionStore.js`).
    setupRead: true,
  };
  Object.defineProperty(sibling, "accessToken", { value: session.accessToken, enumerable: false, writable: false });
  return sibling;
}

/**
 * A group chat's session at its home in the pin (`chatHome`), or `null`. The setup row's names, read as a chat reads
 * (`READS_AS_CHAT`), hold only the home to edit, so the rules refuse a write anywhere else there. Never reached
 * through `sessionForContext`: only the group turn's own memory is written through it (`agent/chatHome.js`).
 */
export function sessionForChatHome(session) {
  const setup = session?.setupReach;
  if (!setup || typeof setup.workspaceId !== "string" || typeof setup.chatHome !== "string") return null;
  if (!(setup.grantedNames || []).includes(READS_AS_CHAT.slice(1))) return null;
  const scopes = effectiveScopes(session.grantScopes, setup.role).filter((scope) => scope === SCOPE_READ || scope === SCOPE_WRITE);
  if (!scopes.includes(SCOPE_WRITE)) return null;
  const sibling = {
    ...session,
    workspaceId: setup.workspaceId,
    workspaceSlug: setup.slug,
    workspaceKind: setup.kind,
    role: setup.role,
    scope: visibilityTierForGrant(scopes, setup.role),
    scopes,
    grantedGroups: grantedGroupsOf(setup.grantedNames),
    chatNames: chatNamesOf(setup.grantedNames),
    room: null,
    setupReach: null,
    chatHome: setup.chatHome,
  };
  Object.defineProperty(sibling, "accessToken", { value: session.accessToken, enumerable: false, writable: false });
  return sibling;
}

/**
 * `@seyi`, `seyi` and `Seyi` are one name; anything the gateway would not read
 * out of a URL is not a name at all.
 *
 * The same shape rules `splitWorkspacePath` applies, because a context is
 * addressed by one namespace whichever door it arrives through — and applying
 * them here means a hostile argument is a refusal rather than a control-plane
 * round trip.
 */
function normalizeContextName(name) {
  if (typeof name !== "string") return null;
  const trimmed = name.trim().replace(/^@/, "").toLowerCase();
  if (!SLUG_PATTERN.test(trimmed)) return null;
  if (RESERVED_FIRST_SEGMENTS.has(trimmed)) return null;
  return trimmed;
}

/**
 * The names a grant reads one context with, each as `@name`.
 *
 * A Tex guest chat's (`READS_AS_CHAT`) rules arrive already read for it: a row its group holds is `team`, every other
 * row `private` (`apps/convex/functions/lib/nodes/chatFolders.ts`). So the guest marker, which would shut those `team`
 * rows, and the row tokens the reading already used are dropped; the chat marker and its group's name are kept. Only
 * a session's own rules are read this way: `accessForLiveGrant` judges a grant by somebody else's rules and keeps
 * every name, so there the guest marker still shuts `team`.
 */
/**
 * Rule A (flag `tex.group-rule-a`; `docs/decisions/texting-assistant/group-rule-a.md`): how a group chat reads a workspace
 * whose row carries its people (`sessionPayload.js` `roomPeopleOf`). A note opens only when it opens for every person,
 * and a write goes only where the asker's own role can write. This is the one place it is decided: every `canSee` call
 * site already judges with the session's `scope` and `grantedGroups`, so they are set here to the room's, and nothing
 * downstream changes. Null for a row with no people (rule A off, or a chat with a guest): today's reading stands.
 *
 * Why one tier and one set of names is exact (`privacy/engine.js` `canSee`):
 *  - `private` exactly when every person is an owner there. This lifts the team-tier cap group grants were minted
 *    with (`textGroups.ts`: never `context:private`) for such a room alone. The grant's scopes still never hold
 *    `context:private`, so what asks for that scope itself (the person's texts backup, `readsPrivateAnywhere`) stays shut;
 *  - a sealed note opens through a row token alone, whatever the tier, so row tokens (`#...`) are those every person
 *    holds. An owner is handed the row tokens the others hold outside sealed folders (`textGroupReach.ts`
 *    `ownerRoomNames`), which opens nothing new to them, so a note shared by name with everyone else opens;
 *  - any other named note opens at `private` regardless, so only the `team`-tier people's names have to agree on it.
 *
 * The asker's own personal workspace (`askerOwn`) is never written and never read at `private` from a chat: it reads
 * at `team` with the guest marker, so only a note shared by name with everyone else in the chat opens there.
 *
 * The asker is the grant's own person (`actorUserId`). One missing from the room reads as a `member`: read only.
 * `asker` is how the asker alone would read it, for `askerCanOpen` (`tools/roomRefusal.js`), and is never what a
 * call is answered with.
 */
export function roomReading(entry, actorUserId, grantScopes) {
  const people = entry?.people;
  if (!Array.isArray(people) || people.length === 0) return null;
  const own = entry.askerOwn === true;
  const asker = people.find((person) => person.userId === actorUserId) ?? null;
  const role = own ? "member" : (asker?.role ?? "member");
  const scopes = effectiveScopes(grantScopes, role);
  const scope = !own && people.every((person) => person.tier === "private") ? "private" : "team";
  const held = (person) => new Set(person.grantedNames);
  const all = people.map(held);
  const teamTier = people.filter((person) => person.tier !== "private").map(held);
  const names = [];
  for (const name of all[0]) {
    if (name.startsWith("#") && all.every((set) => set.has(name))) names.push(name);
  }
  const candidates = new Set(teamTier.flatMap((set) => [...set]));
  for (const name of candidates) {
    if (!name.startsWith("#") && teamTier.every((set) => set.has(name))) names.push(name);
  }
  const grantedGroups = grantedGroupsOf(names);
  if (own) grantedGroups.add(READS_AS_GUEST);
  const askerNames = asker === null ? null : grantedGroupsOf(asker.grantedNames);
  const askerReads = asker === null ? null : { scope: asker.tier === "private" ? "private" : "team", grantedGroups: askerNames };
  return { role, scopes, scope, grantedGroups, askerCanEdit: role === "owner" || role === "editor", asker: askerReads };
}

/** What a session keeps of its room (`roomReading`), or null: whether the asker may write, and how they alone read. */
export function roomFactsOf(room) {
  if (room === null) return null;
  return Object.freeze({ askerCanEdit: room.askerCanEdit, asker: room.asker });
}

/**
 * The names a group chat reads its asker's own personal workspace with (`sessionPayload.js` `askerOwn`): the guest
 * marker alone, at the `team` tier, so no private, `team`, sealed or named note there opens (`privacy/engine.js`
 * `canSee`), and the workspace object renders its guest rules, which narrow further.
 *
 * From 2026-11-26 this row read at the private tier and the model was only told not to quote it: "read wide, say
 * narrow", with the Room check the one thing holding a private note back (register P-8). Sayo approved narrowing it
 * at 12:35 AM ET on 2026-11-30 and Seyi said go at 12:47: a group reads of its asker's notes only what reaches the chat
 * itself (shared with it, through its home), plus, once they exist, typed releases. The row stays, so a send as the
 * asker's own account still knows whose it is (`tools/ownAccountTarget.js`); such a send never opens this store.
 */
export function askerOwnNames() {
  return new Set([READS_AS_GUEST]);
}

export function grantedGroupsOf(names) {
  const all = (names || []).map((name) => `@${name}`);
  if (!all.includes(READS_AS_CHAT)) return new Set(all);
  return new Set(all.filter((name) => name === READS_AS_CHAT || !name.startsWith("@#")));
}

/**
 * The name that opens a bot's own private folder to its own run or its helper's (`privacy/engine.js` `ownFolderName`;
 * `docs/decisions/privacy-and-sharing/bots-own-folder.md`): only on a run's grant, only in the workspace the grant was
 * minted for, only where that is its person's own personal workspace, and only `bots/<person>/<bot>`. The bot is the
 * grant's own client id, which the control plane wrote as it minted, never anything a call says. A run addressing
 * another workspace gets none (`sessionForContext` does not ask), so a bot of the same name elsewhere opens nothing.
 */
export function ownFolderNames(session, workspace) {
  if (workspace.workspaceId !== session.defaultWorkspaceId || workspace.kind !== "personal" || workspace.role !== "owner") return [];
  if (workspace.askerOwn === true) return [];
  const bot = botOfClient(session.clientId) ?? helperOfClient(session.clientId);
  if (bot === null) return [];
  return [workspace.slug, ...(workspace.aliases ?? [])].map((person) => ownFolderName(`bots/${person}/${bot}`)).filter((name) => name !== null);
}

/**
 * A Tex guest chat's names as its grant holds them, each as `@name`, row tokens included, so a workspace object can
 * render the chat's rules itself (`workspaceStore/chatRules.js`); `null` for
 * every other reader. Set beside `grantedGroups` wherever a session is derived, so a sibling never keeps another
 * workspace's chat names.
 */
export function chatNamesOf(names) {
  const all = (names || []).map((name) => `@${name}`);
  return all.includes(READS_AS_CHAT) ? all : null;
}

/**
 * Whether a covered workspace answers to `name`: its handle, or one of its former names (a changed username keeps
 * its old ones, `apps/convex/functions/lib/usernameChange.ts`). Only names the control plane listed for a workspace
 * this connection already covers, so an alias widens nothing: it is a second spelling of a row already here.
 */
export function answersTo(entry, name) {
  return entry.slug === name || (Array.isArray(entry.aliases) && entry.aliases.includes(name));
}

function selectWorkspace(session, slug) {
  if (!slug) {
    const fallback = session.workspaces.find((w) => w.workspaceId === session.defaultWorkspaceId);
    // A default that is not in the covered set is a control-plane bug. It is
    // not silently replaced with `workspaces[0]`: quietly serving *a* workspace
    // when the named one was wrong is how a tenancy bug becomes a leak.
    if (!fallback) {
      throw new SessionRefusal(401, "invalid_token", "The access token is invalid or expired.");
    }
    return fallback;
  }
  const match = session.workspaces.find((w) => answersTo(w, slug));
  if (!match) {
    throw new SessionRefusal(
      403,
      "insufficient_scope",
      "This connection has no access to that context."
    );
  }
  return match;
}

/**
 * Whether this connection can write in *any* context it reaches.
 *
 * `tools/list` is a courtesy and `callToolForSession`'s gate is the control, so
 * this may only ever be too generous — and being too *mean* is the failure that
 * actually turns up. Somebody whose client is connected to a workspace they are
 * only a `member` of would otherwise be shown no write tools at all, in a
 * session where they own another context and can write there; an agent cannot
 * ask for a tool it was never told about, so a listing filtered by the current
 * context quietly removes a capability the connection has.
 *
 * The per-call gate still decides *where*, from the addressed context's own
 * role, and says which context refused. Offer what the connection can do;
 * refuse where it cannot.
 *
 * It lives here rather than in `index.js` because it is a scope question, and
 * the clamp that answers it is this module's. A second copy of `effectiveScopes`
 * reasoning anywhere else is the drift this file exists to prevent.
 */
export function writesAnywhere(session) {
  if (hasScope(session, SCOPE_WRITE)) return true;
  const granted = session?.grantScopes || session?.scopes || [];
  return (session?.workspaces || []).some((entry) =>
    effectiveScopes(granted, entry.role).includes(SCOPE_WRITE)
  );
}

/**
 * Normalize the deliberately small session row returned for a live socket.
 *
 * The control plane re-reads the grant and membership; this module still owns
 * the role/scope clamp. Keeping that clamp here prevents the websocket path
 * from growing a second definition of what an editor, member, or owner may do.
 * `null` is the ordinary answer for a revoked or otherwise stale grant. Any
 * malformed non-null row also fails closed rather than being coerced.
 */
export function accessForLiveGrant(raw, expectedWorkspaceId) {
  if (raw === null) return null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (typeof raw.grantId !== "string" || !raw.grantId) return null;
  if (typeof raw.workspaceId !== "string" || raw.workspaceId !== expectedWorkspaceId) return null;
  if (!Array.isArray(raw.scopes) || raw.scopes.some((scope) => typeof scope !== "string")) {
    return null;
  }
  if (typeof raw.role !== "string" || !raw.role) return null;
  if (raw.kind !== "personal" && raw.kind !== "shared") return null;
  if (
    raw.grantedNames !== undefined &&
    (!Array.isArray(raw.grantedNames) || raw.grantedNames.some((name) => typeof name !== "string"))
  ) {
    return null;
  }
  const grantedGroups = new Set();
  for (const name of raw.grantedNames || []) {
    const normalized = name.trim().replace(/^@/, "").toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{1,64}$/.test(normalized) && !ROW_NAME_PATTERN.test(normalized)) return null;
    grantedGroups.add(`@${normalized}`);
  }
  const scopes = effectiveScopes(raw.scopes, raw.role);
  return {
    grantId: raw.grantId,
    workspaceId: raw.workspaceId,
    role: raw.role,
    kind: raw.kind,
    scopes,
    scope: visibilityTierForGrant(scopes, raw.role),
    grantedGroups,
  };
}

/**
 * Whether this connection reads at the private tier in ANY context it covers.
 *
 * `writesAnywhere`'s argument, for the other tier. A tool that only an owner
 * may use is still worth advertising to somebody who owns one of the contexts
 * they reach — hiding it would take the capability away rather than refuse it
 * in the places it does not apply — and the per-call gate decides *where*, from
 * the addressed context's own scope.
 *
 * The tier is `private` for exactly one role: the owner of that context,
 * holding `context:private`. `effectiveScopes` is the clamp that says so, and
 * this reuses it rather than restating the rule.
 */
export function readsPrivateAnywhere(session) {
  if (hasScope(session, SCOPE_PRIVATE)) return true;
  const granted = session?.grantScopes || session?.scopes || [];
  return (session?.workspaces || []).some((entry) =>
    effectiveScopes(granted, entry.role).includes(SCOPE_PRIVATE)
  );
}
