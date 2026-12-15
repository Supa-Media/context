import { hasScope, SCOPE_WRITE } from "../session.js";
import { objectReader } from "../store/objectLookup.js";

const CONSOLE_CLIENT_ID = "context_console";
const SCOPE_FIELDS = [
  "workspace",
  "project",
  "step",
  "revision",
  "policyRevision",
  "chartRevision",
  "area",
  "decision",
];
const identifier = (value) => typeof value === "string" && value.trim() !== "";

/**
 * Attribute a vote inside the gateway. The caller supplies only position and
 * outcome. The handler supplies its resolved session, request store, and
 * current proposal scope and positions from workspace storage.
 */
export async function signDecisionVote({ session, store, scope, positions, vote }) {
  if (
    !vote ||
    Object.keys(vote).length !== 2 ||
    !Object.hasOwn(vote, "position") ||
    !Object.hasOwn(vote, "outcome") ||
    !identifier(vote.position) ||
    !["approve", "decline"].includes(vote.outcome) ||
    !SCOPE_FIELDS.every((field) => identifier(scope?.[field]))
  ) {
    throw new TypeError("Invalid decision vote");
  }
  const { position, outcome } = vote;
  const voteScope = Object.fromEntries(SCOPE_FIELDS.map((field) => [field, scope[field]]));
  const matches = positions.filter((seat) => seat.id === position);
  const [seat] = matches;
  const grantId = session?.grantId;
  if (
    matches.length !== 1 ||
    !identifier(seat.actor) ||
    !["human", "bot"].includes(seat.kind) ||
    !identifier(grantId) ||
    !identifier(session.actorUserId) ||
    !identifier(session.actorClientId) ||
    session.workspaceId !== voteScope.workspace ||
    store?.actor?.workspaceId !== voteScope.workspace ||
    store.actor.grantId !== grantId ||
    store.actor.userId !== session.actorUserId ||
    store.actor.clientId !== session.actorClientId ||
    store.objectReading?.workspaceId !== voteScope.workspace ||
    !hasScope(session, SCOPE_WRITE) ||
    session.helper ||
    session.texChatId
  ) {
    throw new Error("Decision vote principal is not authorized");
  }

  const reader = objectReader(store.objectReading);
  if (typeof reader?.client?.mail?.bound !== "function") throw new Error("Decision vote identity unavailable");
  const answer = await reader.client.mail.bound({ ...reader.judged, grantId });
  if (
    answer?.served !== true ||
    answer.behind === true ||
    !Array.isArray(answer.bots) ||
    answer.bots.some((bot) => !identifier(bot?.bot))
  ) {
    throw new Error("Decision vote identity unavailable");
  }

  // Console is a reserved first-party client. A connector's human grant owner
  // and display name are never evidence that the person cast the vote.
  const console = session.actorClientId === CONSOLE_CLIENT_ID;
  const actor =
    seat.kind === "human"
      ? console && answer.bots.length === 0
        ? session.actorUserId
        : null
      : !console
        ? answer.bots.find((binding) => binding.bot === seat.actor)?.bot
        : null;
  if (actor !== seat.actor) throw new Error("Decision vote principal is not authorized");
  return Object.freeze({ ...voteScope, position, outcome, actor, grantId });
}
