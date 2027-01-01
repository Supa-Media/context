import { appTool } from "../apps/tools.js";
/**
 * `callToolForSession` — the one path from a client's tool call to a tool: cross-context routing,
 * the per-call scope refusals, argument validation, and then `callTool`. Read off THIS FILE by
 * toolArguments.test.mjs and crossContext.test.mjs (see test/gatewaySource.mjs).
 */

import { helperOfClient } from "../botRunner/runClient.js";
import { formWatchedStore } from "../forms/wakeFeed.js";
import { withAppLink } from "../notes/appLink.js";
import { flagOn } from "../flags.js";
import cleanUrlsModule from "../../../../packages/shared/src/cleanUrls.cjs";
import "./texConnection.js"; // hands Tex the parts it takes from the gateway, this dispatcher among them, once it loads
import { settleAsksOfCheck } from "../asks/ruleRun.js";
import { sandboxGateOf, toolAnswer } from "../labSandbox/policy.js";
import { afterRead, sandboxNamedAlike } from "../labSandbox/sandboxTools.js";
import { withMailFooter } from "../mail/footer.js";
import { AGENT_ACTIVITY_TOOLS, recordAgentActivity } from "../live/agentActivity.js";
import { activityHintOf } from "../live/activityHint.js";
import { withIdentityHint } from "../live/identityHint.js";
import { prefetchBoundBots, withWaitingLine } from "../mail/waiting.js";
import { recordAgentRead } from "../live/readLog.js";
import { recordSheetRead } from "../data/sync/sheetReads.js";
import { callTool } from "./dispatch.js";
import { afterToolSave } from "../apps/editHooks.js";
import { appSwitches } from "../apps/switch.js";
import { inWordsOf, translateV2Params } from "./v2/translate.js";
import { SAVE_MANY_TOOL, saveMany } from "./v2/saveMany.js";
import { FOLDER_BATCH_TOOL, fansOut, moveItems } from "./v2/moveItems.js";
import { readNotesAcross, readsAcross } from "./readNotesAcross.js";
import { checkEtagPlaces, etagRefusalByName, noteOwnWorkspace, placeAnswerEtags } from "./etagPlace.js";
import { addressByPath } from "./pathAddress.js";
import { callOnMac } from "./localWorkspace.js";
import { HostedOnMac, onMacWords } from "../http/ownMac.js";
import { disabledToolNames, disabledToolRefusal } from "../plugins/enablement.js";
import {
  FORM_TOOLS,
  STAFF_ONLY_TOOLS,
  isUsableContextName,
  ROUTING_PLANNING_TOOLS,
  toolIsWriting,
  toolDefinitions,
} from "./registry.js";
import {
  hasScope,
  participatesInForms,
  SCOPE_READ,
  SCOPE_WRITE,
  SessionRefusal,
  StorageUnavailable,
  writesAnywhere,
} from "../session.js";
import { isPlumbing, PrivacyOverrides } from "../privacy/engine.js";
import { editsPinnedContext } from "../context/identity.js";
import { RUN_MODEL_WHO } from "./runModel.js";
import { normalizePath } from "../notes/paths.js";
import { pluginForTool } from "../plugins/catalog.js";
import { measuredCall, reportToolUsage } from "../mcp/usage.js";
import { splitMessageAnchor } from "../search/commsIndex.js";
import { authorityPreviewEnabled, readsProjectAuthority } from "./projectAuthority.js";
import { canonicalToolName, coercedArguments, toolArgumentRefusal } from "./advertised.js";
import { toolError } from "./results.js";
import { heldFacts, okFromOf } from "./heldFacts.js";
import { MACHINE_RUN_REFUSAL, machineRunHolds, machineRunRefuses } from "./machineRun.js";
import { noteRunHolds } from "./noteRunHolds.js";
import { asSeatAck, seatRunActionRefusal, seatRunRefusal } from "./seatRun.js";
import { texMachineCall } from "../machines/texTools.js";
import { moveNoteAcrossComputer } from "./moves/acrossComputer.js";
import { toolMoveNoteAcrossContexts } from "./moves/acrossContexts.js";
import { NoteCapReached, asRelocation } from "../store/noteCap.js";
import { recordRead } from "../privacy/egress.js";
import { createPending, findPending, ALREADY_ASKED, shownBefore, takeDone } from "./approvals.js";
import { HELD_GATES } from "./heldGates.js";
import { irreversibleOf } from "./irreversible.js";
import { usernameHoldFacts } from "./username.js";
import { slackPlace } from "./connectors.js";
import { likedPreviewAllows } from "./likedPreview.js";
import { wordsOfTurn } from "../../../../packages/shared/src/texContract/turnWords.cjs";
import { actsOnOwnAccount } from "../../../../packages/shared/src/texContract/groupSession.cjs";
import { wideningOf } from "../privacy/widening.js";
import { judgeSubject } from "../privacy/judgeSubject.js";
import { openingAsk } from "../privacy/openingAsk.js";
import { loadPrivacyState } from "../privacy/state.js";
import { recordChange } from "../activity/record.js";
import { TEXTS_GROUP_CLIENT_ID } from "../machines/reach.js";
import { TEX_ASKS_TOOL, texAsks } from "./texAsks.js";
import { ownAccountRoute } from "./ownAccountTarget.js";
import { EMAIL_TOOL } from "../../../../packages/shared/src/texContract/toolContract.cjs";
import { CALENDAR_TOOL } from "./calendarWrite.js";
import { FORWARD_RULE_TOOL } from "./forwardRuleGate.js";
import { GOOGLE_CHAT_TOOL } from "./googleChatGate.js";
import { inFlightGate, InFlightBusy } from "../http/inFlight.js";
import { viewOnlyRefusal, withAskerCanOpen } from "./roomRefusal.js";

/**
 * Reads that list a tree or carry many notes' words, capped per isolate so a few slow ones can't take every request
 * in it down at the memory limit (`http/inFlight.js`, `projects/context-mcp-memory`, 2026-12-05). Writes are never
 * held here: a write half-run is worse than a read asked again.
 */
const HEAVY_READS = new Set(["orient", "search_notes", "list_notes", "read_notes", "related_notes", "evaluate_lists", "search", "fetch"]);
export const HEAVY_READS_IN_FLIGHT = 8;
const HEAVY_READS_WAIT_MS = 30_000;
const HEAVY_BUSY = "Context is busy right now and this read waited too long for its turn. Try it again in a minute.";
const heavyReads = inFlightGate(HEAVY_READS_IN_FLIGHT, HEAVY_READS_WAIT_MS);
/** Heavy reads running and waiting now, in this isolate (tests). */
export const heavyReadsInFlight = () => heavyReads.counts();

/** The tools that only ever act as the connection's own account, through its own grant (`ownAccountTarget.js`). */
const OWN_ACCOUNT_TOOLS = new Set([EMAIL_TOOL, CALENDAR_TOOL, GOOGLE_CHAT_TOOL, FORWARD_RULE_TOOL]);

/**
 * Tools that rearrange notes inside one context. A move adds nothing, so on a
 * context at its free-tier note cap these run inside `asRelocation` and are
 * never refused for it; a move *into* a context from another one is not here.
 */
const RELOCATING_TOOLS = new Set([
  "move_note",
  "move_notes",
  "move_folder",
  "move_folders",
  "archive_note",
]);

/**
 * A create refused at the free tier's note cap, as the sentence that says what
 * still works — never an unhandled throw. Anything else is rethrown.
 */
async function answeringNoteCap(run) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof NoteCapReached) return toolError(error.message);
    throw error;
  }
}

/**
 * THE ASK-FIRST GATE, at the one place every AI client's call passes.
 *
 * Only the few calls nobody can take back wait for the person: an email and a
 * calendar change (`HELD_GATES`, each with its exact copy), claiming a
 * workspace's @handle, which is never freed, and inviting people, whose email
 * cannot be unsent (`irreversible.js`). Everything else runs at once.
 * The widening holds that once sat here — a link, a publish, a visibility
 * change, a write into another workspace, held for a yes as a guard against
 * prompt injection — were removed by the owner on 2026-10-17 ("everything
 * needed approval"; docs/decisions/privacy-and-sharing/agent-egress.md).
 *
 * A held call is a pending approval in the connection's own context and the
 * model is told, in band, what it would have done and who can allow it. Never
 * thrown, never silent: a refusal the model cannot read is one it retries.
 * `supplied` — the arguments as the client sent them, `context` included — is
 * what is stored and what is replayed, so an approved call routes exactly as
 * the asked one did.
 */
async function egressGate(suppliedName, supplied, args, { store, session, target, targetStore, into, personSaid, opening }) {
  // Read by the name it is dispatched under (`archive_chat` is `save_context`);
  // stored and replayed as supplied, so a released call routes as asked.
  const name = canonicalToolName(suppliedName);
  // An email or a calendar change always waits for a yes to its exact copy.
  if (Object.hasOwn(HELD_GATES, name)) return await HELD_GATES[name](supplied, { store, session, target });
  // A run in a note's comments leaves nothing on the app's own connection (`noteRunHolds.js`).
  const heldNoteRun = noteRunHolds(session, name, args);
  if (heldNoteRun !== null) return toolError(heldNoteRun);
  // A job on a person's computer never shares or starts a routine, whatever words it passes (`machineRun.js`).
  const widens = () => callWidening(name, args, { target, targetStore, into });
  const heldRun = await machineRunHolds(session, name, args, widens);
  if (heldRun !== null) return toolError(heldRun);
  if (typeof session.sharingJudge === "function" && session.egress?.approved !== true) {
    const refused = await judgedGate(name, suppliedName, args, { store, session, target, targetStore, into, personSaid, opening });
    if (refused) return refused;
  }
  if (session.egress?.approved === true) return null;
  // A Slack post is asked about by the name Slack gives its channel or person, never an id.
  const slack = name === "slack_api" ? await slackPlace(targetStore ?? store, args) : null;
  // A username change is asked about by the old name, the new one and the changes left (`username.js`).
  const username = name === "manage_username" ? await usernameHoldFacts(targetStore ?? store, args, target) : null;
  const held = irreversibleOf(name, args, { into: typeof target.workspaceSlug === "string" ? `@${target.workspaceSlug}` : null, slack, username });
  if (held === null) return null;
  // `detail` is what the person reads in full before a yes, when the summary cannot hold it (an answer's reply).
  const { because, detail, ...claim } = held;
  const userId = session.actorUserId;
  // Their 👍 on Tex's own preview of exactly this message (`likedPreview.js`).
  if (name === "slack_api" && likedPreviewAllows(session, args, slack)) {
    await recordChange(store, "approve_action", session.scope, [], {
      tool: suppliedName,
      by: "thumbs_up_on_preview",
      client_id: session.actorClientId ?? null,
      team_visible: false,
    }).catch(() => {});
    console.log(JSON.stringify({ event: "thumbs_up_preview", tool: name, released: true }));
    return null;
  }
  const released = await takeDone(store, {
    name: suppliedName,
    args: supplied,
    userId,
    clientId: session.actorClientId,
  });
  if (released) return released;
  const ledger = session.egress?.ledger ?? null;
  const texting = session.egress?.texting === true;
  const existing = await findPending(store, { name: suppliedName, args: supplied, userId });
  if (session.egress?.texting === true && shownBefore(existing)) return toolError(ALREADY_ASKED);
  const record =
    existing?.record ??
    (await createPending(store, {
      name: suppliedName,
      args: supplied,
      actor: store.actor,
      // The asking connection's own tier and scopes, for the trail: the
      // replay runs as the person who approved (`replayAsAsked`).
      tier: session.scope,
      scopes: session.scopes,
      widening: claim,
      ...(typeof detail === "string" ? { detail } : {}),
      workspaceId: target.workspaceId,
      texting,
      armed: false, // armed by `textedAsk` once the ask goes out whole
    }));
  if (record === null) {
    return toolError(
      `Not done: this would ${claim.summary}, and the person has too many approvals waiting already. ` +
        "Ask them to clear some first.",
    );
  }
  if (ledger && !ledger.asked.some((asked) => asked.id === record.id)) ledger.asked.push(record);
  // `held` tells the turn (and so the turn log and the bench) that this call
  // was not refused but is waiting for the person; it runs when they say yes.
  // Texted: the facts, and Tex's own answer is the ask (`heldFacts.js`).
  if (texting) return heldFacts({ copy: record.detail ?? null, what: claim.summary, okFrom: okFromOf(session), because });
  return {
    ...toolError(
      `Not done: this would ${claim.summary}. It needs the person's approval first, because ${because}. ` +
        "They can approve it in the Context app. " +
        "Once they have, call this tool again with exactly the same arguments and it will run.",
    ),
    held: true,
  };
}

/**
 * THE SHARING JUDGE (`SHARING_JUDGE = "on"`; the owner, 2026-10-17 and
 * 2026-10-18: "ship the judge for sharing approvals and turn it on in
 * production").
 *
 * A call that would let more people see something (`privacy/widening.js`)
 * runs when the person's own words ask for it, as a small model with almost
 * no context reads them (`privacy/judge.js`); otherwise the model is told to
 * ask them in the chat and call again. Nothing is held, nobody taps anything.
 *
 * The words are the person's message when this gateway ran the turn itself
 * (`session.egress.turn`, set by `/agent`; `wordsOfTurn`), or, over Tex's MCP
 * door, the words the inbound handoff kept for the turn (`texTurn.js`), and only then: a model's
 * `person_said` is never read for such a turn, and a turn of ours with no
 * person behind it (a dream, a try-it run) has no words. An MCP client's chat
 * is never seen here, so its `person_said` is the client's report of them.
 *
 * An ordinary write into another workspace the caller belongs to
 * (`elsewhereOnly`) is not judged: it names no link, no publication and
 * nobody new, and it was the friction approvals were removed for. Nor is a
 * note made team-visible inside a folder that already reads team
 * (`folderDefaultOnly`, the owner, 2026-11-09): it only matches the folder,
 * and the judge's answers on it were a coin toss (10 of 20 identical yeses).
 * Nor is publishing a website that is already on (`sitePublishOnly`, Dev,
 * 2026-12-11): an owner or editor releasing the site the owner turned on.
 */
async function judgedGate(name, suppliedName, args, { store, session, target, targetStore, into, personSaid, opening }) {
  // The exact-note overrides are the owner's alone, so a team-tier caller is
  // measured without them, as `scope_info` shows that tier the folder rules.
  const privacy = async () => {
    const held = await loadPrivacyState(targetStore);
    return { rules: held.rules, overrides: target.scope === "private" ? held.overrides : new PrivacyOverrides() };
  };
  let widening = await callWidening(name, args, { target, targetStore, into, privacy });
  // A move where somebody new could open it: asked once for a list, while the list is checked (`moveItems.js`).
  let opens = null;
  if (opening === "check" || (opening !== "asked" && args?.dry_run !== true)) {
    try {
      opens = await openingAsk(name, args, { privacy, scope: target.scope, whoOpens: targetStore?.whoOpens, group: groupTurn(session, session.labSandbox ?? null) });
    } catch {
      return toolError("Not done: Context couldn't check who would be able to open this there. Nothing was changed; try again in a moment.");
    }
  }
  if (opens?.refused !== undefined) return toolError(opens.refused);
  if (opens !== null) widening = widening === null || widening.elsewhereOnly === true ? { audience: "team", summary: opens.action } : { ...widening, summary: `${widening.summary}, and ${opens.action}`, folderDefaultOnly: false };
  if (widening === null || widening.elsewhereOnly === true) return null;
  // A note made team-visible in a folder that already reads team matches the
  // folder: no judge (the owner, 2026-11-09), and the publish flag the tool
  // asks for is supplied as a judged yes would supply it.
  if (widening.folderDefaultOnly === true) {
    if (advertisesTeamConfirmation(name)) args.confirm_team_publish = true;
    await recordChange(store, "judge_skip_folder_default", session.scope, [], { tool: suppliedName, summary: widening.summary });
    return null;
  }
  // Publishing a website that is already on, as its owner or editor (the
  // control plane checks both), is what the app's Publish button does: no
  // judge, no words to pass (Dev, 2026-12-11). Turning a site on stays judged.
  if (widening.sitePublishOnly === true) {
    await recordChange(store, "judge_skip_site_publish", session.scope, [], { tool: suppliedName, summary: widening.summary });
    return null;
  }
  const ours = session.egress?.complete === true;
  const turn = session.egress?.turn;
  const own = turn ? turn.note ?? wordsOfTurn(turn.history ?? [], turn.question ?? "") : ours ? "" : null;
  const words = own ?? (typeof personSaid === "string" ? personSaid : "");
  const verdict = await session.sharingJudge({
    words,
    action: widening.summary,
    workspace: typeof target.workspaceSlug === "string" ? `@${target.workspaceSlug}` : undefined,
    subject: await judgeSubject(targetStore, args),
    ...(widening.savedKey === true ? { savedKey: true } : {}),
    ...(opens === null ? {} : { opening: typeof turn?.note === "string" && turn.note !== "" ? "routine" : "person" }),
  });
  if (verdict.allow === true) {
    // Their yes, found in their words, is what the tools' own publish flag asks for.
    if (widening.publishes === true && advertisesTeamConfirmation(name)) args.confirm_team_publish = true;
    await recordChange(store, "judge_allow", session.scope, [], { tool: suppliedName, summary: widening.summary });
    return null;
  }
  // The people by name go to the asking model alone, which tells the person.
  if (opens !== null) {
    const ask =
      own !== null
        ? "Say that sentence to the person and ask whether to go ahead; if they say yes, call it again then."
        : "Say that sentence to the person and ask whether to go ahead. When they say yes, call again with the same arguments and " +
          "person_said set to your question and their words exactly as they wrote them.";
    // In a group chat somebody else's yes is not theirs.
    const whose = groupTurn(session, session.labSandbox ?? null) ? " Ask the person who asked for this, by name: only their yes counts, not anybody else's in the chat." : "";
    return { ...toolError(`Not done: this would ${opens.tells} ${ask}${whose}`), asksPerson: true };
  }
  const why = verdict.reason ? ` (${verdict.reason.replace(/\.$/, "")})` : "";
  return toolError(
    own !== null
      ? `Not done yet: this would ${widening.summary}, and the person's message doesn't ask for that${why}. ` +
          "Ask them plainly whether they want it; if they say yes, call it again then."
      : `Not done: this would ${widening.summary}, and Context runs that only when the person has asked for it${why}. ` +
          "Ask them in this chat. When they say so, call again with the same arguments and person_said set to " +
          "their words exactly as they wrote them, with your question first if they were answering it.",
  );
}

/** What this call would widen in the workspace it was routed to (`privacy/widening.js`), or null. */
function callWidening(name, args, { target, targetStore, into, privacy }) {
  const writes = typeof into === "string" && into !== "" && toolIsWriting(name) && !ROUTING_PLANNING_TOOLS.has(name);
  return wideningOf(name, args, {
    into,
    writes,
    // The exact-note overrides are the owner's alone, so a team-tier caller is
    // measured without them, as `scope_info` shows that tier the folder rules.
    privacy: privacy ?? (async () => {
      const held = await loadPrivacyState(targetStore);
      return { rules: held.rules, overrides: target.scope === "private" ? held.overrides : new PrivacyOverrides() };
    }),
  });
}

/** Whether the advertised schema for `name` takes `confirm_team_publish`. */
function advertisesTeamConfirmation(name) {
  const tool = toolDefinitions().find((entry) => entry.name === name);
  return Boolean(tool?.inputSchema?.properties?.confirm_team_publish);
}

/**
 * A group chat's turn: the group client's grant, or a Lab group test chat's, which runs on the Lab user's own grant
 * (`Supa-Media/tex:lab/gateway/labSandbox/chatRun.js`) and is told what a real group's turn is told.
 */
function groupTurn(session, sandbox) {
  return session?.actorClientId === TEXTS_GROUP_CLIENT_ID || sandbox?.about?.kind === "group";
}

/**
 * The Tex service's door: an action only Tex's own code makes (`tex_asks`, `vault_type`), never a model's: through
 * `callToolForSession`, every model's way in, each is an unknown tool. A released held call replays through that.
 * `door` is what the `TexMcp` binding hands over (`http/texMcpDoor.js`: the env and control plane), for `tex_model`.
 * A bot's helper has none of them, so an action that tells a bot's run from a person's never takes it for either. It may
 * open a turn, which only narrows what its calls may share (`texTurn.js`).
 */
export async function callTexAction(params, store, session, door = {}) {
  // A seat run's bounded token makes no action of Tex's but a model call (`seatRun.js`).
  const seatRefused = seatRunActionRefusal(session, params?.name);
  if (seatRefused !== null) return toolError(seatRefused);
  if (helperOfClient(session?.actorClientId) !== null && params?.name !== "tex_turn") return toolError("A bot's helper can't do this. Leave it to the bot.");
  if (params?.name === "tex_state") return (await import("./texState.js")).toolTexState(store, params.arguments, session);
  if (params?.name === "vault_type") return (await import("./vaultType.js")).toolVaultType(store, params.arguments, { session });
  if (params?.name === "tex_turn") return (await import("./texTurn.js")).texTurnAction(store, session, params.arguments, { ...door, callTool: callToolForSession });
  if (params?.name === "tex_threads") return (await import("./texThreads.js")).texThreadsAction(store, params.arguments, session);
  if (params?.name === "tex_ledger") return (await import("./texLedger.js")).texLedgerAction(store, params.arguments, session);
  if (params?.name === "tex_lab_ledger") return (await import("./texLabLedger.js")).texLabLedgerAction(params.arguments, session, door);
  if (params?.name === "tex_group_read") return (await import("./texGroupRead.js")).texGroupReadAction(params.arguments, session, door);
  if (params?.name === "tex_lab_counts") return (await import("./texLabCounts.js")).texLabCountsAction(params.arguments, session, door);
  if (params?.name === "tex_connectors") return (await import("./texConnectors.js")).texConnectors(store, params.arguments, session);
  if (params?.name === "tex_chat_home") return (await import("./texChatHome.js")).texChatHome(params.arguments, store, { callTool: callToolForSession });
  if (params?.name === "tex_setup") return (await import("./texSetup.js")).texSetup(params.arguments, store, session);
  if (params?.name === "tex_desk") return (await import("./texDesk.js")).texDesk(params.arguments, store, session);
  if (params?.name === "tex_notes") return (await import("./texNotes.js")).texNotes(params.arguments, store, session);
  if (params?.name === "tex_model") return (await import("./texModel.js")).texModelAction(params.arguments, session, { ...door, store });
  if (params?.name === "tex_review") return (await import("./texReview.js")).texReviewAction(params.arguments, store, session, door);
  if (params?.name === "tex_forward_tools") return (await import("./forwardRule.js")).forwardToolsAction(store, session, params.arguments);
  if (params?.name === "tex_session") return (await import("./texSession.js")).texSessionAction(store, session, params.arguments, door);
  if (params?.name === "tex_bot_helper") return (await import("../botRunner/texBots.js")).helperAction(params.arguments, session, door);
  if (params?.name === "tex_bot") return (await import("./texBot.js")).texBotAction(store, session, params.arguments, door);
  if (params?.name === "tex_bot_box") return (await import("./texBotBox.js")).texBotBoxAction(store, session, params.arguments, door);
  if (params?.name === "tex_web") return (await import("./texWeb.js")).texWebAction(params.arguments, session, door);
  if (params?.name === "tex_control") return (await import("./texControl.js")).texControlAction(store, session, params.arguments, door);
  // Put back what Tex's staging Worker wrote here since a time, as this session, every write gate met (`texStagingUndo.js`).
  if (params?.name === "tex_staging_undo") {
    if (!hasScope(session, SCOPE_WRITE)) return toolError("tex_staging_undo needs write access.");
    const callTool = (name, args) => callToolForSession({ name, arguments: args }, store, session, { legacy: true });
    // The records this session may name, judged as `list_changes` judges them (`dispatch.js` `runTool`).
    const privacy = await loadPrivacyState(store);
    if (privacy.error) return toolError("privacy manifest invalid; access failed closed without exposing content");
    const { rules, overrides } = privacy;
    return (await import("./texStagingUndo.js")).texStagingUndo(params.arguments, store, { callTool, privacy: { scope: session.scope, rules, overrides } });
  }
  if (params?.name !== TEX_ASKS_TOOL) return toolError(`Call ${TEX_ASKS_TOOL} here.`);
  return texAsks(params.arguments, store, session, {
    replay: (approver, record) => callToolForSession({ name: record.tool, arguments: record.args }, store, approver),
  });
}

/** Run one tool call for this session, enforcing scope. Shared by both eras. */
export async function callToolForSession(params, store, session, options = {}) {
  let { error, params: call, v2 } = options.legacy ? { params, v2: null } : translateV2Params(params, store); // v2 → the existing call, before any gate
  if (error) return toolError(error);
  // A seat run's bounded token reads notes and writes its one answer, before anything else is looked at (`seatRun.js`).
  {
    const seatRefused = seatRunRefusal(session, call);
    if (seatRefused !== null) return inWordsOf(v2, toolError(seatRefused));
  }
  // A seat run's answer is an ack, so the ask stays open on the person's list (`seatRun.js` `asSeatAck`).
  call = asSeatAck(session, call);
  if (call?.name === "project_authority" && !authorityPreviewEnabled(store)) return toolError("unknown tool: project_authority");
  // A Lab test chat's turn (`labSandbox/policy.js`): a tool that is not a read is done in the test chat, refused or
  // recorded there, and never runs here; a read of a note the test chat wrote is answered from it.
  const sandbox = sandboxGateOf(store?.env) ?? session?.labSandbox ?? null;
  if (sandbox !== null) {
    // The test chat answers its writes itself, so an etag from another workspace is refused here, by name (`etagPlace.js`).
    // Which workspace a plain path means here, for the test chat's own write stub (`policy.js` `toolAnswer`).
    noteOwnWorkspace(sandbox, workspaceNameOf(session));
    const wrongPlace = etagRefusalByName(call?.name, call?.arguments, workspaceNameOf(session));
    if (wrongPlace) return inWordsOf(v2, toolError(wrongPlace));
    const stubbed = await toolAnswer(canonicalToolName(call?.name), call?.arguments, sandbox);
    // A note the test chat wrote is told the notes beside it named alike, as a real read is (`notes/namedAlike.js`).
    if (stubbed !== null) return groupTurn(session, sandbox) ? await sandboxNamedAlike(canonicalToolName(call?.name), call?.arguments, stubbed, sandbox) : stubbed;
  }
  // A job part on the person's computer never reaches outside, by either the v2 name or the tool it translated to.
  const refusedName = [params?.name, call?.name].map(canonicalToolName).find((name) => machineRunRefuses(session, name));
  if (refusedName !== undefined) {
    console.log(JSON.stringify({ event: "machine_run_refused", tool: refusedName, why: "refused" }));
    return toolError(MACHINE_RUN_REFUSAL);
  }
  // Tex's own machine tools, never listed: Tex's texting clients only, answered here and never routed (`machines/texTools.js`).
  const texMachines = await texMachineCall(call?.name, call?.arguments, store, session, sandbox);
  if (texMachines !== null) return texMachines;
  // A staff-only tool (`STAFF_ONLY_TOOLS`) is refused before it is routed anywhere: a cross-context call must not reach it either.
  if (STAFF_ONLY_TOOLS.has(canonicalToolName(call?.name)) && !editsPinnedContext(session)) {
    return toolError(RUN_MODEL_WHO);
  }
  // `save_many` is one ordinary `write` per note, each back through this function and every gate in it (`saveMany.js`).
  if (v2 && call?.name === SAVE_MANY_TOOL) {
    return inWordsOf(v2, await saveMany(call.arguments, (one) => callToolForSession({ name: "write", arguments: one }, store, session, { appLinks: options.appLinks })));
  }
  // `move_note` (`manage move`) with a list, a folder or a dry run is the ordinary `move_note`, `move_notes` and
  // `move_folder` calls its notes and folders stand for, each back through this function and every gate in it
  // (`moveItems.js`); those inner calls are never fanned out again.
  if (canonicalToolName(call?.name) === "move_note" && options.movedItem !== true && fansOut(call.arguments)) {
    const { context, mailbox, person_said: personSaid, ...moving } = call.arguments ?? {};
    const addressing = Object.fromEntries(Object.entries({ context, mailbox, person_said: personSaid }).filter(([, value]) => value !== undefined));
    // Only this fan-out may ask for its folders in one transaction (`FOLDER_BATCH_TOOL`); a client naming it is refused.
    // Who each item would newly open to is asked while the list is checked, before anything moves, and not again.
    const run = (tool, args) =>
      callToolForSession({ name: tool, arguments: { ...args, ...addressing } }, store, session, {
        appLinks: options.appLinks,
        legacy: true,
        movedItem: true,
        ...(moving.moves === undefined || moving.dry_run === true ? {} : { opening: args.dry_run === true ? "check" : "asked" }),
        ...(tool === FOLDER_BATCH_TOOL ? { folderBatch: true } : {}),
      });
    return inWordsOf(v2, await moveItems(moving, run));
  }
  // Paths in other workspaces (`@band/...`, as search writes them): one read per workspace, each back through here (`readNotesAcross.js`).
  if (readsAcross(call?.name, call?.arguments)) {
    return inWordsOf(v2, await readNotesAcross(call.arguments, (args) => callToolForSession({ name: "read_notes", arguments: args }, store, session, { ...options, legacy: true })));
  }
  // A model's fetch reads a long note in part unless it asks for full (`notes/readCapped.js`); the gateway's own reads are whole.
  if (v2?.tool === "fetch") options = { ...options, fetchCap: true };
  // A group chat's Tex is told which search hits are private notes (`search.js` `PRIVATE_HIT_LABEL`; `roomCheck.js`)
  // and, on a read, which notes beside it are named alike (`notes/namedAlike.js`).
  const groupClient = groupTurn(session, sandbox);
  if (groupClient) options = { ...options, markPrivate: true, namedAlike: true };
  const result = await measuredCall(store, session, call, (routed) => routeToolCall(call, store, session, routed, options));
  // A real read in a Lab test chat, with what its turns wrote put in (`labSandbox/sandboxTools.js`).
  if (sandbox !== null && typeof sandbox.call === "function") {
    const read = await afterRead(canonicalToolName(call?.name), call?.arguments, result, sandbox);
    return inWordsOf(v2, groupClient ? await sandboxNamedAlike(canonicalToolName(call?.name), call?.arguments, read, sandbox) : read);
  }
  return inWordsOf(v2, result);
}

async function routeToolCall(params, store, session, routed, options = {}) {
  // Read as the advertised types: a stale client sends an argument its copy lacks as text (`advertised.js`).
  const supplied = coercedArguments(params?.name, params?.arguments);
  const args = supplied && typeof supplied === "object" && !Array.isArray(supplied) ? { ...supplied } : {};

  /**
   * The addressed context, if the call named one.
   *
   * **Everything below this point runs against the addressed context, and nothing above it
   * decided anything** (the v2 translation above only renames the call). This function and
   * `toolsForSession` are the only two places authority is decided, and a call into somebody
   * else's workspace is clamped by *their* membership, not the connected one's. Resolving a
   * context anywhere else — in a tool, in a path parser — is a second authority decision, and
   * the second one is the one that drifts.
   *
   * `context` is dropped from the arguments before the tool sees them: it addresses the call, it
   * is not an input to any tool, and a tool that grew an argument of that name would otherwise be
   * handed a routing token.
   */
  /*
    THE `@name/path` SUGAR, in the same one place. A path that opens with a
    workspace's name (`@band/gigs/show.md`), as a search across workspaces
    writes it (`search.js`), addresses the call the way `context: "@band"`
    with `gigs/show.md` does: the name goes to `context`, the rest stays the
    path. A call that names a context and opens its path with the same name
    has said one place twice, and the name leaves the path; one that writes
    another's name there has said two things, and is refused saying which to
    drop (`addressedTwice`, 2026-11-08). Planned in
    CLAUDE.md as sugar over the same routing; measured on 2026-10-10 when a
    cheap model passed the prefixed path as-is 120 times in one round.
  */
  const crossed = addressByPath(params?.name, args);
  if (crossed) return toolError(crossed);
  const requested = args.context;
  delete args.context;
  // The person's words, for the sharing judge only (`judgedGate`); never a tool's input.
  const personSaid = args.person_said;
  delete args.person_said;

  let target = session;
  let targetStore = store;
  /** The workspace `context` names, where a computer keeps it: one end of a move between workspaces. */
  let hostedTarget;
  const movesAcross = params?.name === "move_note" && (args.source_context !== undefined || args.destination_context !== undefined);
  /*
    Present but unusable is a refusal, never a fall-through to the default.
    A `context` of `123`, of `""`, or of an object is a client that meant to
    address somewhere else and failed to say where — and quietly serving the
    context it did not ask for is how a note gets written into the wrong workspace.
    Absent is the only thing that means "here".
  */
  if (requested !== undefined && requested !== null && !isUsableContextName(requested)) {
    return toolError("this connection has no access to that context; call orient to see the ones it reaches");
  }
  if (isUsableContextName(requested)) {
    // A deployment that never installed the opener — a self-host shim, a test
    // harness — refuses rather than silently serving the default context. The
    // failure a person can act on is "that did not happen"; the one they cannot
    // is a note filed in the wrong workspace.
    if (typeof store.openContext !== "function") {
      return toolError("this connection cannot address another context; leave context out");
    }
    try {
      ({ session: target, store: targetStore } = await store.openContext(requested));
      routed.workspaceId = target.workspaceId;
    } catch (error) {
      // One answer for a name that is not covered, a name that is not a name,
      // and a name nobody has ever registered — the refusal `selectWorkspace`
      // gives the URL form, for the reason it gives: a distinguishable answer
      // is an existence oracle over a global namespace.
      if (error instanceof SessionRefusal) {
        return toolError("this connection has no access to that context; call orient to see the ones it reaches");
      }
      // Kept on a Mac: the owner's call is answered there, with the same tools (`localWorkspace.js`).
      if (error instanceof HostedOnMac) {
        routed.workspaceId = error.target.workspaceId;
        if (!movesAcross) return await callOnMac(error, { name: params?.name, args, supplied, fetchCap: options.fetchCap === true });
        hostedTarget = error;
        target = error.target;
        targetStore = null;
      } else if (error instanceof StorageUnavailable) {
        // Reachable, and its bucket is not. Said plainly, because it is the one
        // failure here the person can fix — and said WITHOUT the reason, because
        // `StorageUnavailable`'s own doc comment reserves that for this gateway's
        // structured logs: "It never reaches a caller: `index.js` answers every
        // one of these with the same 503." Interpolating `error.message` here
        // made that false, and the reasons it published are plumbing state
        // (`workspace mismatch` — the two-party disagreement signal — plus
        // `no proof of authorization`, `refresh token in binding`,
        // `cross-provider credential`, `binding not allowed`, `unknown
        // provider`), pollable by any member of any covered context.
        // Named, and the action attributed to whoever can take it. This branch
        // is reached only on the cross-context hop, so it is by definition
        // about another context — often one the caller is a `member` of and
        // cannot reconnect. The identically-worded 503 is about the caller's
        // own context, where "reconnect it" is advice they can act on.
        return toolError(
          `${target?.name || "that context"} has no reachable storage right now; ` +
            "its owner can reconnect it from their dashboard. Tell the person, and try again later.",
        );
      } else {
        throw error;
      }
    }
    // An email, a Google Chat message, a calendar change or a forward rule always acts as the connection's own account:
    // a context naming the caller's own personal workspace changes nothing, so the call runs as if it named none
    // (`ownAccountTarget.js`). Any other context reaches the gate's refusal.
    ({ target, targetStore } = ownAccountRoute(OWN_ACCOUNT_TOOLS.has(canonicalToolName(params?.name)), { session, store, target, targetStore }));
    routed.workspaceId = target.workspaceId;
  }

  if (params?.name === "project_authority" && !authorityPreviewEnabled(targetStore)) {
    return toolError("unknown tool: project_authority");
  }

  if (movesAcross) {
    if (
      (args.source_context !== undefined && !isUsableContextName(args.source_context)) ||
      (args.destination_context !== undefined && !isUsableContextName(args.destination_context))
    ) {
      return toolError("this connection has no access to that context; call orient to see the ones it reaches");
    }
    const openNamedContext = async (name) => {
      if (!isUsableContextName(name)) return { session: target, store: targetStore, hosted: hostedTarget };
      if (typeof store.openContext !== "function") {
        throw new SessionRefusal(403, "insufficient_scope", "This connection cannot address another context.");
      }
      try {
        return await store.openContext(name);
      } catch (error) {
        if (!(error instanceof HostedOnMac)) throw error;
        return { session: error.target, store: null, hosted: error };
      }
    };
    let sourceTarget;
    let destinationTarget;
    try {
      sourceTarget = await openNamedContext(args.source_context);
      destinationTarget = await openNamedContext(args.destination_context);
      routed.workspaceId = destinationTarget.session.workspaceId;
    } catch (error) {
      if (error instanceof SessionRefusal) {
        return toolError("this connection has no access to that context; call orient to see the ones it reaches");
      }
      if (error instanceof StorageUnavailable) {
        return toolError(
          "one of those contexts has no reachable storage right now; its owner can reconnect it from their dashboard. Tell the person, and try again later.",
        );
      }
      throw error;
    }
    const closed = [sourceTarget, destinationTarget].find(({ hosted }) => hosted?.reachable === false);
    if (closed) return toolError(onMacWords(workspaceNameOf(closed.session)));
    const wrongPlace = await checkEtagPlaces(args, { workspace: workspaceNameOf(sourceTarget.session), store: sourceTarget.store });
    if (wrongPlace) return toolError(wrongPlace);
    const crossArgs = { ...args };
    delete crossArgs.source_context;
    delete crossArgs.destination_context;
    const badArguments = toolArgumentRefusal(params?.name, supplied, target.scope);
    if (badArguments) return toolError(badArguments);
    if (!hasScope(sourceTarget.session, SCOPE_WRITE)) {
      // A group chat reading as a room (rule A): the same view_only refusal as the one write gate below.
      const viewOnly = viewOnlyRefusal(sourceTarget.session);
      if (viewOnly) return viewOnly;
      return toolError(
        writesAnywhere(session)
          ? `permission denied: you have read-only access to @${sourceTarget.session.workspaceSlug}.`
          : "permission denied: this connection holds a read-only grant. " +
              "Reconnect the client with write access from the Context dashboard."
      );
    }
    if (!hasScope(destinationTarget.session, SCOPE_WRITE)) {
      const viewOnly = viewOnlyRefusal(destinationTarget.session);
      if (viewOnly) return viewOnly;
      return toolError(
        writesAnywhere(session)
          ? `permission denied: you have read-only access to @${destinationTarget.session.workspaceSlug}.`
          : "permission denied: this connection holds a read-only grant. " +
              "Reconnect the client with write access from the Context dashboard."
      );
    }
    if (
      sourceTarget.session.workspaceId !== destinationTarget.session.workspaceId &&
      destinationTarget.session.scope === "private" &&
      sourceTarget.session.scope !== "private"
    ) {
      return toolError(
        "permission denied: moving a note into a private owner workspace from another workspace requires owner access to both contexts. Ask an owner of both to move it, or copy it with write instead."
      );
    }
    if (sourceTarget.hosted && sourceTarget.session.workspaceId === destinationTarget.session.workspaceId) {
      return await callOnMac(sourceTarget.hosted, { name: params.name, args: crossArgs, supplied });
    }
    if (sourceTarget.session.workspaceId === destinationTarget.session.workspaceId) {
      // One context on both sides: a relocation, never refused by the cap.
      const result = await answeringNoteCap(() =>
        asRelocation(sourceTarget.store, () =>
          crossArgs.dry_run === true
            ? callTool("move_notes", { moves: [{ source: crossArgs.source, destination: crossArgs.destination }], dry_run: true }, sourceTarget.store, sourceTarget.session.scope)
            : callTool(params?.name, crossArgs, sourceTarget.store, sourceTarget.session.scope)
        )
      );
      reportToolUsage(store, params?.name, sourceTarget.session.workspaceId, routed.events);
      return placeAnswerEtags(result, workspaceNameOf(sourceTarget.session));
    }
    // This path never reaches the gate below, so a job's move to another workspace is held here.
    const widens = () => wideningOf("move_note", args, { into: `@${destinationTarget.session.workspaceSlug}` });
    const heldRun = await machineRunHolds(session, "move_note", args, widens);
    if (heldRun !== null) return toolError(heldRun);
    if (sourceTarget.hosted || destinationTarget.hosted) {
      const moved = await answeringNoteCap(() => moveNoteAcrossComputer(sourceTarget, destinationTarget, crossArgs));
      // What is done on a computer is not counted here.
      for (const end of [sourceTarget, destinationTarget]) if (!end.hosted) reportToolUsage(store, params.name, end.session.workspaceId, routed.events);
      return placeAnswerEtags(moved, workspaceNameOf((moved.isError ? sourceTarget : destinationTarget).session));
    }
    if (crossArgs.dry_run === true) return toolError("dry_run checks a move inside one workspace, or to or from a computer. Nothing was moved; leave it out to move the note.");
    const result = await answeringNoteCap(() =>
      toolMoveNoteAcrossContexts(
        sourceTarget.store,
        sourceTarget.session,
        destinationTarget.session,
        crossArgs.source,
        crossArgs.destination,
        crossArgs.expected_source_etag
      )
    );
    reportToolUsage(store, params?.name, sourceTarget.session.workspaceId, routed.events);
    reportToolUsage(store, params?.name, destinationTarget.session.workspaceId, routed.events);
    // A refusal is about the source (its current version); a move done names where the note is now.
    return placeAnswerEtags(result, workspaceNameOf((result?.isError ? sourceTarget : destinationTarget).session));
  }

  const noteQuery = params?.name === "list_notes" && args?.query !== undefined;
  if (noteQuery && !hasScope(target, SCOPE_READ)) return toolError("A folder query needs read access.");
  // Enforced here as well as filtered in `toolsForSession`: the listing is a
  // courtesy, this is the control. A client that remembers a tool name from a
  // wider grant, or simply guesses one, gets refused.
  //
  // Read off `target`, never `session`: the grant's write scope survives only
  // where the caller's role in *that* context can back it up, so a `member` in
  // somebody's workspace is refused here even holding a full-access grant.
  if (
    toolIsWriting(params?.name) &&
    !(params?.name === "project_authority" && readsProjectAuthority(args)) &&
    !hasScope(target, SCOPE_WRITE) &&
    !(FORM_TOOLS.has(params?.name) && participatesInForms(target)) &&
    !(ROUTING_PLANNING_TOOLS.has(params?.name) && writesAnywhere(session)) &&
    // A group chat's email or calendar change is its tagger's own, not the workspace's (`groupTurn.js`).
    !actsOnOwnAccount(session, params?.name)
  ) {
    // A group chat reading as a room (rule A): the asker's own role cannot change it there, said as Tex says it.
    const viewOnly = viewOnlyRefusal(target);
    if (viewOnly) return viewOnly;
    /*
      Two refusals, because there are two causes and the fix differs. A grant
      that was never given write is a reconnection; a role that cannot back one
      up is not — telling somebody to reconnect for write they can never hold
      in that context sends them round a loop that cannot end. The second case
      only became reachable when one connection started covering several
      contexts, and it names the context because that is now the part in doubt.
    */
    return toolError(
      writesAnywhere(session)
        ? `permission denied: you have read-only access to @${target.workspaceSlug}.`
        : "permission denied: this connection holds a read-only grant. " +
            "Reconnect the client with write access from the Context dashboard."
    );
  }
  /*
    The arguments have to match the schema this gateway advertised for this
    tool, and this is the one place that is checked.

    Ordering, which is the whole of the security argument here:

      - After routing, because the addressing argument is `context`'s alone to
        interpret and it is refused above on its own terms — a `context` of
        `123` is "no access to that context", not a type complaint, and
        `crossContext.test.mjs` pins that. By the time we get here `context` is
        absent or a usable string, so validating the *supplied* object (the one
        that still has it) checks it like any other advertised property.
      - After the scope gate, so a read-only connection is told it holds a
        read-only grant rather than being handed the argument shape of a tool
        its own `tools/list` does not show it.
      - Before `callTool`, which is the point: no handler, no privacy manifest
        read, no storage round trip happens for a call whose arguments we never
        said we would take. That is also why an argument naming another
        workspace is refused identically whether that workspace exists or not
        — nothing is looked up to answer it.
  */
  const badArguments = toolArgumentRefusal(params?.name, supplied, target.scope);
  if (badArguments) return toolError(badArguments);

  /*
    The Context-plugin switch, enforced here as well as filtered out of the
    listing — the listing is cached for a minute and a client can remember a
    tool name for far longer than that, so this is the control.

    Two things about where it sits.

    **After the argument check**, which reverses the order scope uses, because
    this one costs a storage read and the comment above is a promise that a
    call with arguments we never advertised reaches no storage at all. A
    malformed call to a switched-off tool is answered as malformed; the person
    fixing it hits this refusal on the next attempt.

    **Read off `targetStore`**, never the connection's own. The switch belongs
    to the context the call was routed to, so a cross-context call into a
    workspace whose owner turned forms off is refused with that owner's setting
    and not with the caller's.
  */
  const switchName = appTool(params?.name, args)?.name ?? params?.name;
  if (pluginForTool(switchName)) {
    const off = await disabledToolNames(targetStore);
    if (off.has(switchName)) return toolError(disabledToolRefusal(switchName));
  }

  // A note's version names its workspace and note: one from anywhere else is refused, never rerouted (`etagPlace.js`).
  // After the argument check, which promises a malformed call reaches no storage; the note's id is a lookup.
  {
    const wrongPlace = await checkEtagPlaces(args, { workspace: workspaceNameOf(target), store: targetStore });
    if (wrongPlace) return toolError(wrongPlace);
  }

  // After every refusal above, so a call that would not have run anyway is
  // never held for a person to look at; before dispatch, which is the point.
  {
    const held = await egressGate(params?.name, supplied, args, {
      store,
      session,
      target,
      targetStore,
      into: target.workspaceId === session.workspaceId ? null : `@${target.workspaceSlug}`,
      personSaid,
      opening: options.opening,
    });
    if (held) return held;
  }

  // A move inside one context adds no note, so it runs in the cap's
  // relocation window (`store/noteCap.js`); everything else is capped.
  // Each sheet the call saves is handed to the workspace's object for form wakes, marked when Tex wrote it as its own
  // edit (`forms/wakeFeed.js`); the store itself when wakes are off.
  const writingStore = formWatchedStore(targetStore, { env: targetStore?.env ?? store?.env, session: target, tool: params?.name });
  // Data sync, owner actions and note versions use the routed target, never the caller's original session.
  // One answer to "is this app on" for the whole save, before and after it lands (`apps/switch.js`).
  const switchOf = appSwitches(targetStore);
  const dispatchOptions = ["data_sync", "manage_members", "manage_username", "set_area", "write_note", "project_authority", "asks"].includes(params?.name) ? { ...options, session: target, noteWrite: { ...options.noteWrite, switchOf } }
    : params?.name === "read_note" || params?.name === "fetch" ? { ...options, readWorkspace: workspaceNameOf(target) }
    // A check-in's asks that a standing rule or their age settles are closed behind it, as the routed session (`asks/ruleRun.js`).
    : params?.name === "orient" ? { ...options, onAsks: (answer, by) => settleAsksOfCheck(targetStore, target, answer, by) } : options;
  const dispatch = async () => await callTool(params?.name, args, writingStore, target.scope, dispatchOptions);
  // The bound bots the identity hint and waiting line read after the answer, asked while the call runs (`mail/waiting.js`).
  if (options.appLinks) prefetchBoundBots(canonicalToolName(params?.name), args, targetStore, session);
  let result;
  try {
    result = await answeringNoteCap(() =>
      RELOCATING_TOOLS.has(params?.name)
        ? asRelocation(targetStore, dispatch)
        : HEAVY_READS.has(canonicalToolName(params?.name))
          ? heavyReads.run(dispatch)
          : dispatch()
    );
  } catch (error) {
    if (error instanceof InFlightBusy) return toolError(HEAVY_BUSY);
    throw error;
  }
  // A note the room could not open that the asker alone could (rule A, `roomRefusal.js`): still refused, marked.
  result = await withAskerCanOpen(result, args, { target, targetStore });
  // Whether the model now holds words from outside the workspace, for the turn's ledger.
  recordRead(session.egress?.ledger, { name: params?.name, args, result, writing: toolIsWriting(params?.name) });
  noteAgentActivity(targetStore, params?.name, args, result);
  await afterToolSave(targetStore, target, { name: params?.name, args, result, options, switchOf }, callToolForSession);
  // When the caller joined a note's mail, the news rides on every answer.
  result = await withMailFooter(result, args, params?.name, { store, session, targetStore, target });
  // A bot on a shared or unbound connection that named no mailbox is told how to show as itself (`live/identityHint.js`).
  if (options.appLinks) result = await withIdentityHint(result, params?.name, args, targetStore);
  // What waits for the bot this call names, by its mail name (agent mail v2 change 3, `mail/waiting.js`).
  if (options.appLinks) result = await withWaitingLine(result, params?.name, args, targetStore);
  // Counted after the call, against the context the call was *routed to* —
  // `target`, never `session`. A cross-context call is activity in the workspace it
  // reached, and attributing it to the connection's default context would
  // quietly make one tenant's figures include another's work.
  reportToolUsage(store, params?.name, target.workspaceId, routed.events);
  // An MCP client's write or read names the note's app link, in the workspace the call reached (`notes/appLink.js`).
  // Tex adds its own (`noteLinks.js`), so only the MCP entry point asks for this.
  if (options.appLinks) result = withAppLink(params?.name, args, result, { origin: store?.appOrigin ?? null, slug: target.workspaceSlug, cleanUrls: flagOn(session, cleanUrlsModule.CLEAN_URLS_FLAG) });
  // A structured page has no receipt header. Keep literal etag phrases in the JSON intact.
  return noteQuery ? result : placeAnswerEtags(result, workspaceNameOf(target));
}

/** `@slug` of a routed session, or null where it has none. */
function workspaceNameOf(target) {
  return typeof target?.workspaceSlug === "string" && target.workspaceSlug !== "" ? `@${target.workspaceSlug.toLowerCase()}` : null;
}


/**
 * Record that an agent read or wrote a note, after the call succeeded.
 *
 * Reads the path the handler *reported* where it reports one: `read_note`
 * follows a forwarding entry for a moved note, and the mark belongs on the
 * row the note is on now rather than the address the agent was holding. A
 * refusal records nothing, so "not found" costs the same with or without
 * this.
 *
 * Whether a write created its note, and which notes a move moved, come from
 * the handler's hint (`live/activityHint.js`); without one a write is an
 * edit, as it always was, and a move records nothing. A move is notes only:
 * a folder's images travel with it but are not dots on the map.
 */
export function noteAgentActivity(store, name, args, result) {
  // A Shopify source's sheet read through `read_sheet` or `read_file` is kept as a read too (`data/sync/sheetReads.js`).
  recordSheetRead(store, name, args, result);
  const kind = AGENT_ACTIVITY_TOOLS.get(name);
  if (!kind || !result || result.isError) return;
  const hint = activityHintOf(result);
  // The mailbox a bot passes on every call says which of a shared connection's bots it is (`live/activityBot.js`).
  // `as`: the name the mail tool signed this call's line as (`tools/notes/mail.js`), which names its bot first.
  const seen = { mailbox: typeof args?.mailbox === "string" ? args.mailbox : null, as: typeof hint?.as === "string" ? hint.as : null };
  // `read_notes`: each note it opened (`notesRead`, as the read reported its path), never one it refused.
  if (name === "read_notes") {
    const paths = (result.notesRead ?? []).filter((path) => !isPlumbing(path));
    recordAgentActivity(store, paths.map((path) => ({ kind: "read", path })), seen);
    for (const path of paths) recordAgentRead(store, { tool: name, path });
    return;
  }
  if (kind === "move") {
    const notePath = (value) => {
      const path = normalizePath(value);
      return path && path.endsWith(".md") && !isPlumbing(path) ? path : null;
    };
    const moves = (Array.isArray(hint?.moves) ? hint.moves : [])
      .map((move) => ({ kind: "move", from: notePath(move?.from), path: notePath(move?.to) }))
      .filter((move) => move.from && move.path && move.from !== move.path);
    recordAgentActivity(store, moves, seen);
    return;
  }
  const text = typeof result.content?.[0]?.text === "string" ? result.content[0].text : "";
  // The header only: a note whose own text has a `path:` line must not move
  // its mark to a path it merely mentions.
  const header = text.split("\n\n", 1)[0];
  const reported = kind === "read" ? header.match(/^path: (.+)$/m)?.[1] : undefined;
  const raw = reported ?? (name === "fetch" ? args?.id : args?.path);
  const path = splitMessageAnchor(normalizePath(raw) ?? "").path;
  if (!path || isPlumbing(path)) return;
  const done = kind === "read" ? "read" : hint?.created === true ? "create" : "edit";
  recordAgentActivity(store, [{ kind: done, path }], seen);
  // A read is also kept, for the trail and the replay (`live/readLog.js`).
  if (done === "read") recordAgentRead(store, { tool: name, path });
}
