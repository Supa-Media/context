/**
 * Whether only this person can be behind a save made as `actor` (`actorFor(session)`), so the workspace object may keep it
 * as theirs alone (`workspaceStore/noteSavers.js`): an AI client or a bot they connected. Not the app, whose saves carry
 * what others typed in the same open note, and which names no client when the control plane makes them; not a group chat,
 * where others ask; and not a synced table, whose words come from outside.
 */
const SHARED_CLIENTS = new Set(["context_console", "context_data_sync"]);

export const ownSave = (actor) => typeof actor?.userId === "string" && actor.userId !== "" && typeof actor.clientId === "string" && actor.clientId !== "" && !SHARED_CLIENTS.has(actor.clientId) && actor.groupChat !== true;
