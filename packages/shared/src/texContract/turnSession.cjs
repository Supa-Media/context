/**
 * THE SESSION A TEXTED TURN RUNS ON IN TEX'S OWN WORKER, AS CONTEXT RESOLVED IT
 * (`docs/decisions/texting-assistant/tex-service.md`, "The main texted turn in Tex's Worker").
 *
 * In the gateway, `/agent` runs its turn on the session the request's token resolves to (`apps/mcp/src/session.js`
 * `sessionFromPayload`) and a store the gateway laid its facts on (`http/requestStore.js`). When the turn runs in Tex's
 * Worker, those facts come from Context and from nowhere else: Tex asks the door's `tex_session` action
 * (`apps/mcp/src/tools/texSession.js`) with the person's own grant token, the door resolves that token exactly as
 * `/mcp` does, and answers the session's own fields with `turnSessionFacts`. Tex rebuilds the session with
 * `turnSessionOf`. Nothing the chat object or the turn's caller says is read for any of them, so the facts that widen
 * (the contexts a session reaches, its roles and scopes, the grant's names, whether it is cleared for the person's
 * texts) are always what Context resolved for that grant.
 *
 * Pure: one copy both sides read, never a token (the door leaves the token out; Tex puts its own back, unlisted).
 */

/** The resolved session's own fields, as `sessionFromPayload` writes them. Anything else on a session is not answered. */
const SESSION_FIELDS = Object.freeze([
  "grantId",
  "workspaceId",
  "workspaceSlug",
  "workspaceKind",
  "role",
  "scope",
  "actorUserId",
  "actorClientId",
  "actorClientName",
  "scopes",
  "grantedGroups",
  "chatNames",
  "grantScopes",
  "workspaces",
  "setupReach",
  "texChatId",
  "texTaggerId",
  "texTaggerStaff",
  "helper",
  "expiresAt",
  "toolsListedAt",
  "texterIdentity",
  "flags",
]);

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = (value) => typeof value === "string" && value !== "";
const isTexts = (value) => Array.isArray(value) && value.every((item) => typeof item === "string");
/** A copy that holds data only: what JSON carries, so nothing of a function or a class crosses. */
const plain = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

/**
 * Context's side: the session's own fields and the store facts a turn reads (`searchSettings`, the deployment's search
 * settings; `textsCleared`, whether the session may read the person's texts; `readsAsChat`, whether its grant reads
 * only its chat's home, the privacy engine's own answer), as data. `grantedGroups` is a set on the
 * session and a list here. The token is never answered: it is unlisted on the session and not one of the fields.
 */
function turnSessionFacts(session, { searchSettings = null, textsCleared = false, readsAsChat = false } = {}) {
  const facts = {};
  for (const name of SESSION_FIELDS) {
    const value = session?.[name];
    if (value === undefined) continue;
    facts[name] = name === "grantedGroups" ? [...value] : plain(value);
  }
  return { session: facts, searchSettings: isObject(searchSettings) ? plain(searchSettings) : null, textsCleared: textsCleared === true, readsAsChat: readsAsChat === true };
}

/**
 * Tex's side: the session `facts` describe, with `token` (the grant token Tex already holds and asked with) put back as
 * `accessToken` and `grantToken`, both unlisted as the gateway's session keeps its token, and Context's answers about
 * it as `contextSays` (`readsAsChat`), which Tex reads instead of asking the privacy engine itself. Null for facts that
 * are not the shape Context answers: a session is never pieced together from part of one.
 */
function turnSessionOf(facts, token) {
  if (!isObject(facts) || !isObject(facts.session) || !isText(token)) return null;
  const given = facts.session;
  if (!isText(given.grantId) || !isText(given.workspaceId) || !isText(given.actorUserId) || !isText(given.actorClientId)) return null;
  if (!isTexts(given.scopes) || !isTexts(given.grantedGroups ?? []) || !Array.isArray(given.workspaces) || !given.workspaces.every(isObject)) return null;
  const session = {};
  for (const name of SESSION_FIELDS) if (given[name] !== undefined) session[name] = given[name];
  session.grantedGroups = new Set(given.grantedGroups ?? []);
  Object.defineProperty(session, "accessToken", { value: token, enumerable: false, writable: false });
  Object.defineProperty(session, "grantToken", { value: token, enumerable: false, writable: false });
  session.contextSays = Object.freeze({ readsAsChat: facts.readsAsChat === true });
  return {
    session,
    searchSettings: isObject(facts.searchSettings) ? facts.searchSettings : null,
    textsCleared: facts.textsCleared === true,
    readsAsChat: facts.readsAsChat === true,
  };
}

module.exports = { SESSION_FIELDS, turnSessionFacts, turnSessionOf };
