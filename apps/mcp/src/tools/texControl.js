/**
 * `tex_control`: THE CONTROL PLANE A TEXTED TURN IN TEX'S OWN WORKER ASKS, ANSWERED BY CONTEXT
 * (`docs/decisions/texting-assistant/tex-service.md`, "The main texted turn in Tex's Worker").
 *
 * In the gateway, `/agent` hands its turn this deployment's control-plane client (`controlPlane.js`), and the turn
 * calls it with the session's own token. Tex's Worker holds no control-plane key, so a turn run there
 * (`Supa-Media/tex:tex/gateway/agent/turnControlPlane.js`) asks each of those methods here instead, one op per method, over
 * the Tex service's door with the person's own grant token. Context makes the call with its own credentials:
 *
 *   - Only a texting grant's (one person's, or a group chat's): the turn this answers for is a text's. A routine's own
 *     grant (`context_routines`, `routineHere.js`) reaches only the ops a routine's run calls in-process
 *     (`ROUTINE_OPS`: its turn's row, its tool failures, a page's cover), each a report about its own run; no setting,
 *     vault, group or review op, and no `judge` (the tools that ask it are never a routine's, as in-process). A
 *     check-in's (`context_heartbeat`, `heartbeatHere.js`) reaches only the two a look calls in-process
 *     (`CHECK_IN_OPS`: who the person is, its tool failures).
 *   - The token and the workspace are always the session's own (`session.accessToken`, `session.workspaceId`), never
 *     an argument: each op takes a fixed set of keys, and any other key is refused, so nothing can name another
 *     person, grant, chat or workspace, and no key a control-plane body spreads (`accessToken`,
 *     `expectedWorkspaceId`) can be slipped inside a turn's report or a review. The one workspace an op names, a vault's
 *     (`vaultText`), must be one the session itself reaches as owner or editor.
 *   - A change (`WRITES`) needs write scope, as every write at the door does.
 *   - A widening the in-process turn asks the sharing judge for first (sharing a vault login, sharing a held group
 *     answer, and `judge` itself) is judged here, on the words the handoff kept for the call's turn (`_meta.turn`,
 *     `texTurn.js`), never on words, a verdict or a flag in the call: no `allowed`, `judged` or `words` is read.
 *
 * The answer is the control plane's, as data (`{ answer }`). Spend (`startBuiltinTurn`, `recordBuiltinUsage`) is not
 * here: it is `tex_model`'s `texted-turn` purpose, so a turn's rounds are counted where every round Tex runs is.
 */

import { hasScope, SCOPE_WRITE } from "../session.js";
import { TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID } from "../machines/reach.js";
import { openTurnFor, ROUTINES_CLIENT_ID } from "./texTurn.js";
import { toolError } from "./results.js";
import { HEARTBEAT_CLIENT_ID } from "../../../../packages/shared/src/texContract/texClients.cjs";
import { VAULT_SHARE_ACTION, heldShareAction } from "../../../../packages/shared/src/texContract/judgedActions.cjs";
import { wordsOfTurn } from "../../../../packages/shared/src/texContract/turnWords.cjs";

export const TEX_CONTROL_TOOL = "tex_control";

const TURN_CLIENTS = new Set([TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID]);
/** What a routine's run calls on its control plane in-process (`prepareBookkeeping.js`, `prepareTheAnswer.js`), and nothing else. */
const ROUTINE_OPS = new Set(["recordAgentTurn", "recordToolFailures", "recordPageCover"]);
// And a check-in collects the team's replies to the person's own bug reports, then says which it appended
// (`lib/feedback/answers.ts`): the control plane answers those two to a check-in's grant alone.
const CHECK_IN_OPS = new Set(["texterIdentity", "recordToolFailures", "reportAnswers", "reportAnswered"]);
const REPORT_REFERENCE = /^[0-9a-f]{32}$/;
/** The ops a run on its own short grant reaches, by its client: a routine's and a check-in's. */
const OWN_RUN_OPS = new Map([
  [ROUTINES_CLIENT_ID, ROUTINE_OPS],
  [HEARTBEAT_CLIENT_ID, CHECK_IN_OPS],
]);
/** A control-plane body's own keys: never inside anything an op passes on. */
const RESERVED = new Set(["accessToken", "expectedWorkspaceId", "token", "grantToken", "grantId", "userId", "actorUserId", "workspaceId", "texChatId"]);
/** A report or a review is numbers and codes: bounded, and plain JSON. */
const MAX_PAYLOAD_CHARS = 200_000;
/** A page cover's base64, as `controlPlane/tree.js` takes it. */
const MAX_COVER_CHARS = 2_666_668;
const VAULT_OPS = new Set(["list", "share", "unshare", "only_me", "cut_off"]);

/** An op's own refusal of its arguments, told apart from any answer the control plane gives. */
class ArgError {
  constructor(why) {
    this.why = why;
  }
}
const argError = (why) => new ArgError(why);

const ok = (answer) => ({ content: [{ type: "text", text: JSON.stringify({ answered: answer !== null && answer !== undefined }) }], structuredContent: { answer: answer ?? null } });
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = (value, max = 200) => typeof value === "string" && value !== "" && value.length <= max;
const nameOk = (value) => typeof value === "string" && /^[\w.-]{1,128}$/.test(value);

/** A payload passed on as it is: plain JSON, bounded, with none of a control-plane body's own keys at its top. */
function payloadOf(value) {
  if (!isObject(value)) return null;
  if (Object.keys(value).some((key) => RESERVED.has(key))) return null;
  let text;
  try {
    text = JSON.stringify(value);
  } catch {
    return null;
  }
  return text.length <= MAX_PAYLOAD_CHARS ? JSON.parse(text) : null;
}

/** The workspace a vault op names, when it is one this session reaches as owner or editor; else null. */
function vaultWorkspaceOf(session, workspaceId) {
  const rows = Array.isArray(session?.workspaces) ? session.workspaces : [];
  const row = rows.find((entry) => entry?.workspaceId === workspaceId);
  return row && (row.role === "owner" || row.role === "editor") ? row.workspaceId : null;
}

/** The chat facts a judge ask may carry (`Supa-Media/tex:tex/gateway/agent/consentContext.js`), and the most of each. */
const JUDGE_FACTS = ["where", "offered", "owns"];
const MAX_JUDGE_FACT = 2000;

/**
 * Whether the person's own words, as the handoff kept them for the call's turn, ask for `action`: the door's sharing
 * judge (`session.sharingJudge`, armed by the door) on those words and what the chat was told last. No judge, no turn or
 * no words is a no.
 */
async function judgedHere(store, session, meta, action, facts = {}) {
  if (typeof session?.sharingJudge !== "function") return { allow: false, reason: "no_judge" };
  const turn = await openTurnFor(store, session, meta).catch(() => null);
  const said = typeof turn?.egress?.turn?.question === "string" ? turn.egress.turn.question : "";
  if (turn === null || turn.refused || said === "") return { allow: false, reason: "no_words" };
  // With what the chat was told last, as the handoff kept it from the chat's ledger (`texTurnHistory.js`).
  const words = wordsOfTurn(turn.egress.turn.history ?? [], said);
  try {
    // The chat facts the turn built for its judge (`consentContext.js`) go as data, fenced by the judge (`judge.js`
    // `chatLines`); the person's words are only the ones kept here.
    const verdict = await session.sharingJudge({ ...facts, words, action });
    return { allow: verdict?.allow === true, reason: typeof verdict?.reason === "string" ? verdict.reason.slice(0, 200) : "" };
  } catch {
    return { allow: false, reason: "unreachable" };
  }
}

/**
 * Each op: the keys it takes (`keys`), whether it changes anything (`write`), and the call it makes on the session's
 * own token (`run(cp, session, args, judge)`), or a refusal string when its arguments are wrong.
 */
const OPS = Object.freeze({
  recordAgentTurn: { keys: ["turn"], write: true, run: (cp, s, a) => (payloadOf(a.turn) === null ? argError("Pass turn, the turn's report.") : cp.recordAgentTurn(s.accessToken, s.workspaceId, payloadOf(a.turn))) },
  recordToolFailures: {
    keys: ["kind", "failures"],
    write: true,
    run: (cp, s, a) => {
      const failures = Array.isArray(a.failures) ? payloadOf({ failures: a.failures })?.failures : null;
      return nameOk(a.kind) && Array.isArray(failures) ? cp.recordToolFailures(s.accessToken, s.workspaceId, { kind: a.kind, failures }) : argError("Pass kind and failures.");
    },
  },
  recordPageCover: {
    keys: ["path", "png"],
    write: true,
    run: (cp, s, a) => (isText(a.path, 1024) && isText(a.png, MAX_COVER_CHARS) ? cp.recordPageCover(s.accessToken, s.workspaceId, a.path, a.png) : argError("Pass path and png.")),
  },
  texCommand: { keys: ["command"], write: true, run: (cp, s, a) => (payloadOf(a.command) === null ? argError("Pass command.") : cp.texCommand(s.accessToken, payloadOf(a.command))) },
  workspaceHolders: { keys: ["workspace"], write: false, run: (cp, s, a) => (isText(a.workspace, 80) ? cp.workspaceHolders(s.accessToken, a.workspace) : argError("Pass workspace, a handle.")) },
  groupHold: {
    keys: ["id", "slugs"],
    write: true,
    run: (cp, s, a) => (nameOk(a.id) && Array.isArray(a.slugs) && a.slugs.length <= 24 && a.slugs.every((slug) => isText(slug, 64)) ? cp.groupHold(s.accessToken, { id: a.id, slugs: a.slugs }) : argError("Pass id and slugs.")),
  },
  groupShare: {
    keys: ["groupKey", "id", "chat"],
    write: true,
    judged: (a) => heldShareAction(isText(a.chat, 120) ? a.chat : "the group"),
    run: (cp, s, a) => (nameOk(a.groupKey) && (a.id === undefined || nameOk(a.id)) ? cp.groupShare(s.accessToken, { groupKey: a.groupKey, ...(a.id !== undefined ? { id: a.id } : {}) }) : argError("Pass groupKey.")),
  },
  texterGroups: { keys: [], write: false, run: (cp, s) => cp.texterGroups(s.accessToken, s.workspaceId) },
  texterIdentity: { keys: [], write: false, run: (cp, s) => cp.texterIdentity(s.accessToken, s.workspaceId) },
  memberCardHomes: { keys: [], write: false, run: (cp, s) => cp.memberCardHomes(s.accessToken) },
  accountName: { keys: ["name"], write: true, run: (cp, s, a) => (a.name === undefined || isText(a.name, 120) ? cp.accountName(s.accessToken, a.name) : argError("Pass name as text.")) },
  vaultText: {
    keys: ["workspaceId", "request"],
    write: true,
    judged: (a) => (a.request?.op === "share" ? VAULT_SHARE_ACTION : null),
    run: (cp, s, a) => {
      const where = vaultWorkspaceOf(s, a.workspaceId);
      if (where === null) return argError("Pass the workspaceId of a workspace this grant edits.");
      const request = isObject(a.request) && VAULT_OPS.has(a.request.op) && !Object.keys(a.request).some((key) => RESERVED.has(key)) ? payloadOf(a.request) : null;
      return request === null ? argError("Pass request, a vault op.") : cp.vaultText(s.accessToken, where, request);
    },
  },
  reportAnswers: { keys: [], write: false, run: (cp, s) => cp.reportAnswers(s.accessToken, s.workspaceId) },
  reportAnswered: {
    keys: ["references"],
    write: true,
    run: (cp, s, a) =>
      Array.isArray(a.references) && a.references.length > 0 && a.references.length <= 20 && a.references.every((r) => typeof r === "string" && REPORT_REFERENCE.test(r))
        ? cp.reportAnswered(s.accessToken, s.workspaceId, a.references)
        : argError("Pass references: up to 20 report references."),
  },
  texReviewTier: { keys: [], write: false, run: (cp, s) => cp.texReviewTier(s.accessToken) },
  fileTexReview: { keys: ["review"], write: true, run: (cp, s, a) => (payloadOf(a.review) === null ? argError("Pass review.") : cp.fileTexReview(s.accessToken, payloadOf(a.review))) },
});

/** The ops, in order: the methods a texted turn calls on its control plane (`turnControlPlane.js` holds the same list). */
export const TEX_CONTROL_OPS = Object.freeze(Object.keys(OPS));

/**
 * One `tex_control` call. `door` is what the Tex service's door hands an action (`http/texMcpDoor.js`): this
 * deployment's control plane and the call's `_meta`; without a control plane (Tex in-process) it refuses.
 */
export async function texControlAction(store, session, args, { controlPlane = null, meta = null } = {}) {
  if (controlPlane === null) return toolError("No control plane here. Call it over the TexMcp binding instead.");
  const ownRun = OWN_RUN_OPS.get(session?.actorClientId) ?? null;
  if (!TURN_CLIENTS.has(session?.actorClientId) && ownRun === null) return toolError(`${TEX_CONTROL_TOOL} answers a texting grant's own turn only: call it with the token the text came with.`);
  if (!isText(session.accessToken, 4096) || !isText(session.workspaceId)) return toolError("No grant to ask for. Pass a texting grant, then try again.");
  const a = isObject(args) ? args : {};
  if (ownRun !== null && !ownRun.has(a.op)) return toolError(`This run asks only ${[...ownRun].join(", ")} here. Call one of those, then try again.`);
  if (a.op === "judge") {
    if (Object.keys(a).some((key) => key !== "op" && key !== "action" && !JUDGE_FACTS.includes(key)) || !isText(a.action, 300)) return toolError("judge takes op, action, and optionally where, offered and owns. Pass the action in words, then try again.");
    if (JUDGE_FACTS.some((key) => a[key] !== undefined && !isText(a[key], MAX_JUDGE_FACT))) return toolError(`where, offered and owns are each text of at most ${MAX_JUDGE_FACT} characters. Shorten them, then try again.`);
    const facts = Object.fromEntries(JUDGE_FACTS.filter((key) => a[key] !== undefined).map((key) => [key, a[key]]));
    const verdict = await judgedHere(store, session, meta, a.action, facts);
    return { content: [{ type: "text", text: JSON.stringify({ allow: verdict.allow }) }], structuredContent: verdict };
  }
  const op = typeof a.op === "string" && Object.hasOwn(OPS, a.op) ? OPS[a.op] : null;
  if (op === null) return toolError(`Pass op, one of ${TEX_CONTROL_OPS.join(", ")} or judge.`);
  const extra = Object.keys(a).filter((key) => key !== "op" && !op.keys.includes(key));
  if (extra.length > 0) return toolError(`${a.op} takes ${op.keys.length > 0 ? op.keys.join(", ") : "no arguments"}: the grant names the person, chat and workspace. Drop ${extra.join(", ")}, then try again.`);
  if (op.write && !hasScope(session, SCOPE_WRITE)) return toolError("This grant only reads. Use the texting grant that writes, then try again.");
  const action = typeof op.judged === "function" ? op.judged(a) : null;
  if (action !== null) {
    const verdict = await judgedHere(store, session, meta, action);
    if (!verdict.allow) return toolError("Not done: the person's own message doesn't ask for that. Ask them plainly; if they say yes, call it again then.");
  }
  let answer;
  try {
    answer = await op.run(controlPlane, session, a);
  } catch {
    return toolError("The control plane did not answer. Try again in a minute.");
  }
  if (answer instanceof ArgError) return toolError(`${answer.why} Then try again.`);
  return ok(answer);
}
