/**
 * Asking the Mac a workspace is kept on (`workspaceStore/deviceRelay.js`): one implementation behind the app's
 * `/device-workspace/own` and the MCP tools (`tools/localWorkspace.js`).
 */
import { grantedGroupsOf, SCOPE_PRIVATE, SCOPE_READ, SCOPE_WRITE } from "../session.js";
import { workspaceStub } from "../workspaceStore/api.js";
import { DEVICE_HEADER, DEVICE_PATH, validId } from "../workspaceStore/deviceRelay.js";
import { changesNotes, MAC_ASLEEP, MAC_OLD, MAC_UNCERTAIN } from "../workspaceStore/ownMac.js";
import { readsAsMember } from "../store/objectLookup.js";
import { MACHINE_RUN_CLIENT_ID } from "../tools/machineRun.js";
import { StorageUnavailable } from "../store/factory.js";
import { announceLocalNote } from "../live/presence.js";
import { json } from "./responses.js";

const reply = (value, status) => json(value, status, { "Cache-Control": "no-store" });

/** Only trusted routing fields cross the binding. No original headers or caller-supplied actor. */
export async function forward(env, identity, operation, extra = {}) {
  const stub = workspaceStub(env, identity.workspace);
  if (!stub) return reply({ error: "offline" }, 503);
  const headers = { [DEVICE_HEADER]: JSON.stringify({ ...identity, operation }) };
  if (operation === "socket") headers.Upgrade = "websocket";
  const init = operation === "socket" ? { headers } : { method: "POST", headers, body: JSON.stringify(extra) };
  return await stub.fetch(new Request("https://workspace-store.internal" + DEVICE_PATH, init));
}

/** The caller's row for a workspace that lives on a Mac, or null: any other workspace, or one they don't reach. */
export function hostedOnMac(session, workspaceId) {
  const row = (session?.workspaces ?? []).find((entry) => entry.workspaceId === workspaceId);
  return row?.hosting === "local" ? row : null;
}

/** The app itself, or an AI app somebody connected. Tex and the bots have clients of their own and are not let in. */
const isPersonsClient = (client) => client === "context_console" || client?.startsWith("mcp_") === true;

/** A person's own connection to a workspace they are in: never a group chat, a bot's helper or a bounded run. */
function plainRow(session, workspaceId) {
  const row = hostedOnMac(session, workspaceId);
  if (row === null || row.setupOnly || row.homeOnly || row.people || row.askerOwn) return null;
  if (session.room || session.texChatId || session.helper || session.seatRun || session.actorClientId === MACHINE_RUN_CLIENT_ID) return null;
  // The owner too: Tex's texting sign-in holds `context:private`, and would otherwise be handed the whole Mac.
  if (!isPersonsClient(session.actorClientId)) return null;
  return validId(session.actorUserId) && validId(workspaceId) ? row : null;
}

/**
 * Who may use their own Mac's connection, or null: the owner of a workspace hosted locally, on a connection of their
 * own that reads private notes. That Mac serves them every note it holds.
 */
export function ownIdentity(session, workspaceId) {
  const row = plainRow(session, workspaceId);
  if (row?.role !== "owner" || !(session.grantScopes ?? []).includes(SCOPE_PRIVATE)) return null;
  const person = (session.workspaces ?? []).find((entry) => entry.kind === "personal" && entry.role === "owner")?.workspaceId;
  return validId(person) ? { own: true, workspace: workspaceId, actor: session.actorUserId, person } : null;
}

/**
 * Who somebody is to the Mac that holds a workspace they are in, or null: a member on a connection of their own. The
 * workspace object settles what they may open from this and what it knows itself (`workspaceStore/macPeople.js`).
 */
export function readerOf(session, workspaceId) {
  const row = plainRow(session, workspaceId);
  if (row === null || !["owner", "editor", "member"].includes(row.role)) return null;
  const names = grantedGroupsOf(row.grantedNames);
  // Somebody only let in to what is shared with them is not in the workspace.
  if (!readsAsMember(names)) return null;
  const scopes = session.grantScopes ?? [];
  return { role: row.role, private: row.role === "owner" && scopes.includes(SCOPE_PRIVATE), canWrite: scopes.includes(SCOPE_WRITE), names: [...names] };
}

/** What an owner asks the workspace itself rather than the Mac: who a place is open to, sharing it, and that the Mac's own window changed something. */
const SHARING = { access: { scope: SCOPE_READ, fields: ({ ids }) => ({ ids }) }, share: { scope: SCOPE_WRITE, fields: ({ op: _op, ...change }) => change }, touched: { scope: SCOPE_WRITE, fields: ({ kind }) => ({ kind }) } };

const noteIdIn = (value) => typeof value === "string" && value.length > 0 && value.length <= 256;

/** Runs one command on the Mac as the person who asked. Answers `{result}`, or an error the relay named. */
export async function askOwnMac(env, session, workspaceId, command) {
  const forbidden = () => reply({ error: "forbidden" }, 403);
  const own = ownIdentity(session, workspaceId);
  const reader = readerOf(session, workspaceId);
  const scopes = session.grantScopes ?? [];
  if ((own === null && reader === null) || !scopes.includes(SCOPE_READ)) return forbidden();
  const sharing = Object.hasOwn(SHARING, command?.op ?? "") ? SHARING[command.op] : null;
  if (sharing !== null) {
    // From the app alone, where a person sees who it is they are letting in.
    if (own === null || session.actorClientId !== "context_console" || !scopes.includes(sharing.scope)) return forbidden();
    // Typed in the Mac's own window, which saves on its own disk: whoever else has the note open is told here.
    if (command.op === "touched" && command.kind === "typed") {
      const { id, document: documentId, etag } = command;
      if (![id, documentId, etag].every(noteIdIn)) return reply({ error: "invalid_request" }, 400);
      await announceLocalNote(env, workspaceId, id, { documentId, etag });
      return reply({ result: null });
    }
    // Saved there by something that types in no shared document.
    if (command.op === "touched" && noteIdIn(command.id)) await announceLocalNote(env, workspaceId, command.id);
    return await forward(env, own, command.op, { command: sharing.fields(command) });
  }
  if (changesNotes(command) && !scopes.includes(SCOPE_WRITE)) return forbidden();
  const answer = await forward(env, own ?? { workspace: workspaceId, actor: session.actorUserId }, "ask", { command, reader });
  if (command?.op === "save" && (answer.ok || answer.status === 504)) await announceLocalNote(env, workspaceId, command.id);
  return answer;
}

/**
 * The gateway's own question about a note people type in together (`live/localTyping.js`), or about a form's answers
 * (`askAnswers`), as the person it is for.
 * Never what a caller sent: the record in it is made here, so no client may send one.
 */
export async function askTogether(env, session, workspaceId, command) {
  const own = ownIdentity(session, workspaceId);
  const reader = readerOf(session, workspaceId);
  const scopes = session.grantScopes ?? [];
  if ((own === null && reader === null) || !scopes.includes(SCOPE_READ)) return reply({ error: "forbidden" }, 403);
  if (command.markdown !== undefined && !scopes.includes(SCOPE_WRITE)) return reply({ error: "forbidden" }, 403);
  return await forward(env, own ?? { workspace: workspaceId, actor: session.actorUserId }, "ask", { command, reader, together: true });
}

/**
 * The answers of a form this person may read, where they may not open the note those are kept in
 * (`engine/src/people/answers.rs`). What comes back is for the form tools alone, which show them none of it.
 */
export async function askAnswers(env, session, workspaceId, command) {
  const answer = await askTogether(env, session, workspaceId, command);
  if (command.op === "answers_save" && answer.ok) await announceLocalNote(env, workspaceId, (await answer.clone().json()).result.id);
  return answer;
}

/**
 * Closes a file the gateway just made for the owner of the computer, by a setting of its own: then it stays closed when
 * its folder is shared. It only ever closes, and only what nobody has set yet.
 */
export async function closeMade(env, session, workspaceId, id) {
  const own = ownIdentity(session, workspaceId);
  if (own === null || !(session.grantScopes ?? []).includes(SCOPE_WRITE) || !noteIdIn(id)) return reply({ error: "forbidden" }, 403);
  return await forward(env, own, "share", { command: { id, kind: "note", base: "private", people: [], expected: 0 } });
}

/** Whether that computer lets somebody else, known by their live grant, read the note `command` names. */
export async function macSaid(env, workspaceId, { userId, reader }, command) {
  if (!validId(userId) || !readsAsMember(reader.names)) return false;
  return (await forward(env, { workspace: workspaceId, actor: userId }, "ask", { command, reader, together: true })).ok;
}

/**
 * What opening a workspace that lives on a Mac gives instead of a store. It is a `StorageUnavailable`, so a caller that
 * knows nothing of Macs treats it as a workspace it cannot open now. `run` sends one command as the person who asked.
 */
export class HostedOnMac extends StorageUnavailable {
  constructor(env, session, target) {
    super("hosted on a computer");
    this.name = "HostedOnMac";
    this.target = target;
    this.run = (command) => askOwnMac(env, session, target.workspaceId, command);
    this.answers = (command) => askAnswers(env, session, target.workspaceId, command);
    this.close = (id) => closeMade(env, session, target.workspaceId, id);
    this.reachable = ownIdentity(session, target.workspaceId) !== null || readerOf(session, target.workspaceId) !== null;
  }
}

/** What a person may be told about a workspace on a Mac that this connection does not open. */
export const onMacWords = (name) => `${name} is kept on a computer, and this connection can't open it.`;

/** What to tell somebody when the Mac did not do it, in the words every door uses. */
export function macWords(name, error, { mac = null, seen = true } = {}, role = "owner") {
  const whose = role === "owner" ? "your computer" : "its owner's computer";
  if (error === MAC_ASLEEP) {
    if (role !== "owner") return `${name} is on its owner's computer, which is asleep or offline. It opens again when that computer is on.`;
    return seen
      ? `${name} is on your computer${mac ? ` (${mac})` : ""}, which is asleep or offline. Open the computer to reach it.`
      : `${name} is on your computer, which hasn't connected from your account yet. Open the newest Context app on that computer to reach it from here.`;
  }
  if (error === MAC_OLD) return `${name} is on ${whose}, and the Context app there is too old to open it for you. It works once that app is updated.`;
  if (error === MAC_UNCERTAIN) return `${name} is on ${whose}, and it stopped answering during this change. It may have been saved: read the note again before changing it.`;
  if (error === "too_large") return `That is too large to send to ${whose} from here.${role === "owner" ? " Open Context on the computer instead." : ""}`;
  if (error === "busy") return `${role === "owner" ? "Your computer" : "The owner's computer"} is busy right now. Try again in a moment.`;
  return role === "owner"
    ? `Your computer couldn't do that for ${name}. Open Context on the computer and try again.`
    : `The owner's computer couldn't do that for ${name}. Try again in a moment.`;
}

/** Why a connection whose own workspace has no store in the cloud was refused. */
export function noStorageWords(session) {
  return hostedOnMac(session, session?.workspaceId)
    ? `This workspace is kept on a computer, not in Context's cloud. Connect to your own workspace and name this one as context: "@${session.workspaceSlug}".`
    : "This context has no reachable storage. Reconnect it from the dashboard.";
}
