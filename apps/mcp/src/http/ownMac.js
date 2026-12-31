/**
 * Asking an owner's own Mac for their own notes (`workspaceStore/ownMac.js`): one implementation behind the app's
 * `/device-workspace/own` and the MCP tools (`tools/localWorkspace.js`).
 */
import { SCOPE_PRIVATE, SCOPE_READ, SCOPE_WRITE } from "../session.js";
import { workspaceStub } from "../workspaceStore/api.js";
import { DEVICE_HEADER, DEVICE_PATH, validId } from "../workspaceStore/deviceRelay.js";
import { changesNotes, MAC_ASLEEP, MAC_UNCERTAIN } from "../workspaceStore/ownMac.js";
import { MACHINE_RUN_CLIENT_ID } from "../tools/machineRun.js";
import { StorageUnavailable } from "../store/factory.js";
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

/**
 * Who may use their own Mac's connection, or null: the owner of a workspace hosted locally, on a connection of their
 * own that reads private notes. The Mac serves every note it holds, so a connection approved for team notes only, a
 * group chat, a bot's helper, a bounded run and anybody who is not an owner are all refused before the Mac is asked.
 */
export function ownIdentity(session, workspaceId) {
  const row = hostedOnMac(session, workspaceId);
  if (row === null || row.role !== "owner" || row.setupOnly || row.homeOnly || row.people || row.askerOwn) return null;
  if (session.room || session.texChatId || session.helper || session.seatRun || session.actorClientId === MACHINE_RUN_CLIENT_ID) return null;
  const scopes = session.grantScopes ?? [];
  const actor = session.actorUserId;
  if (!scopes.includes(SCOPE_PRIVATE) || !validId(actor) || !validId(workspaceId)) return null;
  const person = (session.workspaces ?? []).find((entry) => entry.kind === "personal" && entry.role === "owner")?.workspaceId;
  return validId(person) ? { own: true, workspace: workspaceId, actor, person } : null;
}

/** Runs one command on the owner's Mac. Answers `{result}`, or an error the relay named. */
export async function askOwnMac(env, session, workspaceId, command) {
  const identity = ownIdentity(session, workspaceId);
  const scopes = session.grantScopes ?? [];
  if (identity === null || !scopes.includes(SCOPE_READ) || (changesNotes(command) && !scopes.includes(SCOPE_WRITE))) return reply({ error: "forbidden" }, 403);
  return await forward(env, identity, "own", { command });
}

/**
 * What opening a workspace that lives on a Mac gives instead of a store. It is a `StorageUnavailable`, so a caller that
 * knows nothing of Macs treats it as a workspace it cannot open now. `run` sends one command as the person who asked.
 */
export class HostedOnMac extends StorageUnavailable {
  constructor(env, session, target) {
    super("hosted on a Mac");
    this.name = "HostedOnMac";
    this.target = target;
    this.run = (command) => askOwnMac(env, session, target.workspaceId, command);
    this.reachable = ownIdentity(session, target.workspaceId) !== null;
  }
}

/** What a person may be told about a workspace on a Mac that this connection does not open. */
export function onMacWords(name, role) {
  return role === "owner"
    ? `${name} is on your Mac, and this connection can't open it. Reconnect the app with access to your private notes.`
    : `${name} is kept on its owner's Mac, so it can't be opened from here.`;
}

/** What to tell the owner when the Mac did not do it, in the words every door uses. */
export function macWords(name, error, { mac = null, seen = true } = {}) {
  if (error === MAC_ASLEEP) {
    return seen
      ? `${name} is on your Mac${mac ? ` (${mac})` : ""}, which is asleep or offline. Open the Mac to reach it.`
      : `${name} is on your Mac, which hasn't connected from your account yet. Open the newest Context app on that Mac to reach it from here.`;
  }
  if (error === MAC_UNCERTAIN) return `${name} is on your Mac, and it stopped answering during this change. It may have been saved: read the note again before changing it.`;
  if (error === "too_large") return "That is too large to send to your Mac from here. Open Context on the Mac instead.";
  if (error === "busy") return "Your Mac is busy right now. Try again in a moment.";
  return `Your Mac couldn't do that for ${name}. Open Context on the Mac and try again.`;
}

/** Why a connection whose own workspace has no store in the cloud was refused. */
export function noStorageWords(session) {
  return hostedOnMac(session, session?.workspaceId)
    ? `This workspace is kept on a Mac, not in Context's cloud. Connect to your own workspace and name this one as context: "@${session.workspaceSlug}".`
    : "This context has no reachable storage. Reconnect it from the dashboard.";
}
