/**
 * Private action of the Tex service binding. Tex opts in through coordinatorContinuity.
 * Recheck staff, grant, store, and audience here. No model-facing tool or helper route.
 */
import { validCommand, validRef } from "../../../../packages/shared/src/texContract/threadV1.cjs";
import { TEXTS_CLIENT_ID } from "../../../../packages/shared/src/texContract/texClients.cjs";
import { editsPinnedContext } from "../context/identity.js";
import { SCOPE_READ, SCOPE_WRITE, hasScope } from "../session.js";
import { objectReader } from "../store/objectLookup.js";
import { runningBot } from "./botLedger.js";
import { speakersOf } from "./notes/botCards.js";
import { ownWorkspaceSession } from "./ownWorkspaceSession.js";

const denied = { ok: false, code: "unavailable" };
const busy = { ok: false, code: "busy" };
const reply = structuredContent => ({ content: [{ type: "text", text: JSON.stringify(structuredContent) }], structuredContent });

async function query(store, session, args) {
  const bot = runningBot(session);
  const personal = session?.actorClientId === TEXTS_CLIENT_ID && ownWorkspaceSession(session);
  if (session?.onboarding || (!bot && !personal) || !session.actorUserId || !editsPinnedContext(session) || !hasScope(session, SCOPE_READ)) return denied;
  if (args?.v !== 1) return { ok: false, code: "unsupported_version" };
  const { op, command, thread, after = 0, cursor = "0", project, q = "" } = args;
  if (!["command", "snapshot", "history", "ack"].includes(op) || (op === "history" && !thread) ||
      (thread !== undefined && !validRef(thread)) || (project !== undefined && !validRef(project)) ||
      typeof cursor !== "string" || !/^\d{1,9}$/.test(cursor) || typeof q !== "string" || q.length > 512 ||
      !Number.isSafeInteger(after) || after < 0) return denied;
  if (args.forOrigin !== undefined && !validRef(args.forOrigin)) return denied;
  if (op === "ack" && (!bot || !thread || args.ownedBot !== undefined ||
      ![args.ticket, args.requestId].every(value => typeof value === "string" && value.length > 0 && value.length <= 128))) return denied;
  if (op === "command" && ((args.origin !== undefined && (!validRef(args.origin) || args.origin.storeId !== session.workspaceId)) || !validCommand(command) || JSON.stringify(command).length > 64000)) return denied;
  const target = op === "command" ? command.target?.thread ?? command.thread ?? command.destination?.thread ??
    command.destination?.sourceBinding : thread ?? project;
  const workspaceId = target?.storeId ?? args.storeId ?? session.workspaceId;
  let bound = { store, session };
  if (workspaceId !== session.workspaceId) {
    if (!personal) return denied;
    const workspace = session.workspaces?.find(row => row.workspaceId === workspaceId);
    if (!workspace?.slug || !store.openContext) return denied;
    bound = await store.openContext("@" + workspace.slug);
    if (bound.session.workspaceId !== workspaceId || bound.session.actorUserId !== session.actorUserId ||
        !hasScope(bound.session, SCOPE_READ)) return denied;
  }
  if ((op === "command" || op === "ack") && !hasScope(bound.session, SCOPE_WRITE)) return denied;
  // A personal owner must explicitly select their own bot in a reachable workspace.
  // openStore verifies the current card and owner on each call, including retries.
  const owned = args.ownedBot;
  if (owned !== undefined) {
    if (!personal || typeof owned !== "string" || !owned.trim() || owned.length > 128) return denied;
    if (op === "command" && (!args.origin || ["start", "fork"].includes(command.op) ||
        (command.source && (command.source.storeId !== args.origin.storeId || command.source.id !== args.origin.id)))) return denied;
  }
  const reader = objectReader(bound.store.objectReading ?? {});
  if (!reader || reader.judged.audience !== "member" || reader.judged.userId !== session.actorUserId ||
      reader.judged.setupRead || reader.judged.seatRun || bound.store.objectReading.workspaceId !== workspaceId) return denied;
  const result = await reader.client.texThreads({
    ...reader.judged, bot: owned ?? bot, handles: speakersOf(bound.store), home: owned !== undefined || workspaceId === session.workspaceId,
    input: { op, forOrigin: args.forOrigin, ...(op === "ack" ? { ticket: args.ticket, requestId: args.requestId } : {}), command: op === "command" ? command : undefined, thread, project,
      after: op === "history" && args.after === undefined ? Number(cursor) : after,
      offset: Number(cursor), q, activeOnly: args.activeOnly === true, origin: args.origin }
  });
  return reader.settledBehind(result) ? busy : result;
}

export async function texThreadsAction(store, args, session) {
  try {
    return reply(await query(store, session, args));
  } catch {
    // A failed save can have committed. Retry using the same command id only.
    return reply(args?.op === "command" ? { ok: false, code: "uncertain" } : busy);
  }
}
