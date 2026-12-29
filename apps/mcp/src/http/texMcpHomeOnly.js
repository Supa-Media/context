/**
 * A GROUP CHAT THAT READS ONLY ITS HOME, HELD AT TEX'S DOOR (`docs/decisions/texting-assistant/tex-service.md`, "The
 * main texted turn in Tex's Worker"; `chat-homes.md`).
 *
 * A chat whose grant reads as the chat (`READS_AS_CHAT` among its names, the privacy engine's own `readsAsChat`) has
 * its rules rendered for the chat alone: what it holds is `team`, everything else `private`, and the rows it holds only
 * to view are named in `readOnly`. In-process, Tex's group dispatcher (`agent/groupGuests.js` `homeOnlyCallTool`) also
 * turned a few calls away before they reached the gateway, asking the gateway's store for the rules. Tex's own Worker
 * has no store of Context's to ask, so over the `TexMcp` binding the same calls are refused here, from the session the
 * token resolved to and the store opened for it, never from anything Tex sends:
 *
 *   - a tool that publishes, shares or changes who sees something (`HOME_ONLY_REFUSED`);
 *   - a note tool passing an argument that publishes, shares, mails or reaches another context (`WIDER`);
 *   - a note tool naming a path the chat holds only to view (`store.readOnlyAt`, the rules' `readOnly`);
 *   - a move whose destination the chat's own rules do not read at `team`: a note moved there would leave the chat,
 *     whether into another chat's sealed home or anywhere else in the workspace.
 *
 * Only a chat that reaches no shared workspace is narrowed to its home, the in-process turn's own rule (`groupTurn.js`
 * `groupOf`: `reach.length > 0 || !isHomeOnlyChat(session)` is an ordinary group turn). Every group's default row is
 * its home since the asker-reach grants, so `READS_AS_CHAT` alone named every group home-only: on 2026-11-29 a chat of
 * two @supa owners was refused a mail to @supa's Finance six times. A chat that reaches one (`reachedSlugs`) may name
 * it with `context` and mail there, where that workspace's own write gate judges the asker's role; everything else
 * above still holds for it, and a call into a reached workspace skips only the checks that read the home's rules.
 *
 * It may name its own home too (Sayo, 2026-12-26): Tex tells a chat to name `@context-lc` on a read or a write in its
 * home, and every write that did was refused and sent again without the name. `context` naming the home is judged as if
 * it were left out (`namesOwnHome`): every other check still runs on the home's rules, mail, site and share stay
 * refused, and so does any other workspace, and the home as a move's `source_context` or `destination_context`.
 *
 * It may also publish that workspace's website (Seyi, 2026-12-22: Tex changed a site for its owner in a group, then
 * "I can't publish from this chat"): `REACHED_SITE_ACTIONS`, on a site already on. Who may is the control plane's
 * alone, by the asker's own role there (`lib/websites/agentSite.ts`). Turning a site on and its domain stay refused.
 *
 * Each by name, after the six's translation and before routing, in the words the in-process dispatcher used, so a
 * turn is told the same thing wherever it runs. The store's own checks (the write gate, the move tools' destination
 * tier, `readOnlyAt` on every put, the seal in `canSee`) stay beneath this, unchanged; this only says no sooner and
 * plainly, and refuses what those checks would let through for a role (a share minted after the note is written).
 */

import { PINNED_CONTEXT_NAME } from "../../../../packages/shared/src/texContract/pinnedContext.cjs";
import { readsAsChat } from "../privacy/engine.js";
import { teamCanSee } from "../tools/texConnection.js";
import { toolError } from "../tools/results.js";
import { translateV2Params } from "../tools/v2/translate.js";

/** Tools such a chat never runs, whoever asks: each publishes, shares, changes who sees something or invites. */
export const HOME_ONLY_REFUSED = Object.freeze([
  "set_visibility", "set_folder_visibility", "set_encryption", "rotate_encryption_keys", "create_link", "revoke_link",
  "vault_share_link", "invite_member", "manage_members", "manage_username", "join_workspace", "apply_layout", "migrate_storage_layout",
]);

/** A note tool's arguments such a chat never passes. */
const WIDER = Object.freeze(["site", "mail", "mailbox", "seat_check", "ask_lead", "share", "share_short", "visibility", "confirm_team_publish", "context", "source_context", "destination_context"]);

/**
 * The note tools whose paths are checked against what the chat holds to view only, and whose moves must stay inside it:
 * Tex's dispatcher's five, the six's `save_many` carrier (`write_notes`), which saves each of its notes as one write,
 * and `move_note`'s list (`moves`), whose notes and folders each move as one ordinary move.
 */
const NOTE_TOOLS = new Set(["write_note", "write_notes", "move_note", "move_notes", "move_folder", "archive_note"]);

/** Whether `session`'s grant reads as its chat's home only: the privacy engine's answer for its own names. */
export function readsOnlyItsHome(session) {
  return readsAsChat(session?.grantedGroups);
}

/** A call into a reached workspace may name it and mail there; another context or a share stays refused. */
const REACHED_ONLY = Object.freeze(["context", "mail", "mailbox"]);

/** What a call may do with a reached workspace's website: see it, publish it, and read a kept version to put back. */
const REACHED_SITE_ACTIONS = Object.freeze(["status", "check", "publish", "screenshot", "history"]);

/**
 * The shared workspaces a home-only grant reaches beside its home, by every name each answers to, read from the
 * grant's own rows as `groupTurn.js` `reachOf` reads them: never the default (the home), a setup-only pin, another
 * home-only row or the asker's own personal workspace (read only, `askerOwn`).
 */
export function reachedSlugs(session) {
  const rows = Array.isArray(session?.workspaces) ? session.workspaces : [];
  const home = session?.defaultWorkspaceId ?? session?.workspaceId;
  const names = new Set();
  for (const row of rows) {
    if (row?.workspaceId === home || row?.setupOnly === true || row?.homeOnly === true || row?.askerOwn === true) continue;
    for (const name of [row?.slug, ...(Array.isArray(row?.aliases) ? row.aliases : [])]) {
      if (typeof name === "string" && name !== "") names.add(name.toLowerCase());
    }
  }
  return names;
}

const slugOf = (value) => (typeof value === "string" ? value.trim().replace(/^@/, "").toLowerCase() : "");

/**
 * Whether `context` names the chat's own home: the pin's name, on a grant whose default row is a home-only one with a
 * home. `addressChatHomeWhenNamed` (`tools/texChatHome.js`) opens that home, and nothing else, for the name.
 */
function namesOwnHome(session, context) {
  if (slugOf(context) !== slugOf(PINNED_CONTEXT_NAME)) return false;
  const rows = Array.isArray(session?.workspaces) ? session.workspaces : [];
  const home = rows.find((row) => row?.workspaceId === (session.defaultWorkspaceId ?? session.workspaceId));
  return home?.homeOnly === true && typeof home.chatHome === "string" && slugOf(home.slug) === slugOf(PINNED_CONTEXT_NAME);
}

/** Every note path a note tool's arguments name, and the ones a move would put a note at. */
function notePaths(name, args) {
  const moves = (name === "move_notes" || name === "move_note") && Array.isArray(args.moves) ? args.moves : [];
  const notes = name === "write_notes" && Array.isArray(args.notes) ? args.notes : [];
  const from = [args.path, args.source, args.folder, ...moves.map((move) => move?.source), ...notes.map((note) => note?.path)];
  const to = [args.destination, ...moves.map((move) => move?.destination)];
  const strings = (list) => list.filter((value) => typeof value === "string" && value !== "");
  return { all: strings([...from, ...to]), to: name.startsWith("write_") || name === "archive_note" ? [] : strings(to) };
}

/**
 * The refusal for a tool call a home-only chat's `session` may not make over the binding, or null. `legacy` keeps the
 * pre-v2 names, as the call itself does (`callToolForSession`). A six call that does not translate is left to the
 * dispatcher, which refuses it the same way.
 */
export async function texMcpHomeOnlyRefusal(params, store, session, { legacy = false } = {}) {
  if (!readsOnlyItsHome(session)) return null;
  const { error, params: call } = legacy ? { params } : translateV2Params(params, store);
  if (error) return null;
  const name = call?.name;
  const args = call?.arguments !== null && typeof call?.arguments === "object" ? call.arguments : {};
  if (HOME_ONLY_REFUSED.includes(name)) {
    return toolError(`${name} can't be used from this chat: it reads only its own folder, and nothing is published, shared or made visible to more people from here. Say in a line that its owner can do it by texting you on their own.`);
  }
  if (!NOTE_TOOLS.has(name)) return null;
  const reached = reachedSlugs(session);
  const elsewhere = args.context !== undefined && reached.has(slugOf(args.context));
  const atHome = namesOwnHome(session, args.context);
  const allowed = (key) => (key === "context" && atHome) || (elsewhere && (REACHED_ONLY.includes(key) || (key === "site" && REACHED_SITE_ACTIONS.includes(args.site?.action))));
  const wider = WIDER.find((key) => args[key] !== undefined && !allowed(key));
  if (wider) return toolError(`${name} can't pass ${wider} from this chat: it only keeps notes inside what the chat reads.`);
  // A call into a reached workspace is that workspace's to judge: the checks below read the home's rules.
  if (elsewhere) return null;
  const paths = notePaths(name, args);
  const held = paths.all.find((path) => typeof store?.readOnlyAt === "function" && store.readOnlyAt(path));
  if (held) return toolError(`${held} is shared with this chat to view only, so it can't be changed from here.`);
  for (const destination of paths.to) {
    if (!(await teamCanSee(store, destination))) return toolError(`Not moved: ${destination} is outside what this chat can read, and a note moved there would leave the chat.`);
  }
  return null;
}
