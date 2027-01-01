/**
 * The rules a Tex guest chat reads a workspace by, rendered in the workspace's object from the guest rules it holds: a row
 * whose visibility is a row token the chat holds is `team`, every other row `private`. The gateway's chat reader is
 * then judged at its own scope with no names.
 *
 * `chatNames` are the names the chat's grant holds (`session.workspaces[].grantedNames`), with or without `@`.
 */

import { READS_AS_CHAT, READS_AS_GUEST } from "../privacy/engine.js";

/** The chat's names as tokens (`@#<id>`, `@#<id>!edit`), or null where they are not a list of names. */
export function chatTokens(chatNames) {
  if (!Array.isArray(chatNames) || chatNames.some((name) => typeof name !== "string")) return null;
  return new Set(chatNames.map((name) => (name.startsWith("@") ? name : `@${name}`)));
}

/**
 * A chat's names with what every account may open in the pinned workspace put right by its own rows (`everyAccount`,
 * `rowNames.js`): a row it holds to view alone was copied from elsewhere and goes, and its home, held to edit, stays.
 * Only a chat that reads as a guest beside its home does; one held to its home alone is given nothing more.
 */
export function withEveryAccount(tokens, everyAccount) {
  const held = new Set(tokens);
  if (!Array.isArray(everyAccount) || !held.has(READS_AS_GUEST)) return [...held];
  const own = (name) => !name.startsWith("@#") || name === READS_AS_GUEST || name === READS_AS_CHAT || name.endsWith("!edit") || held.has(`${name}!edit`);
  return [...new Set([...[...held].filter(own), ...everyAccount])];
}

/**
 * `held` (the guest rules, `{folders, notes, accessVersion}`) as the chat holding `tokens` reads them. `readOnly` names
 * the rows it holds without their edit name (`@#<id>!edit`), which the store then never changes (`store/readOnlyRows.js`).
 */
export function chatRulesFrom(held, tokens) {
  const readOnly = { folders: [], notes: [] };
  const read = (visibility, at, list) => {
    if (typeof visibility !== "string" || !visibility.startsWith("@#") || !tokens.has(visibility)) return "private";
    if (!tokens.has(`${visibility}!edit`)) list.push(at);
    return "team";
  };
  return {
    accessVersion: held.accessVersion,
    folders: held.folders.map((folder) => ({ prefix: folder.prefix, visibility: read(folder.visibility, folder.prefix, readOnly.folders) })),
    notes: held.notes.map((note) => ({ path: note.path, visibility: read(note.visibility, note.path, readOnly.notes) })),
    readOnly,
  };
}
