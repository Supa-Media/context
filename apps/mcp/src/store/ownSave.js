/**
 * Whether only this person can be behind a save made as `actor` (`actorFor(session)`), so the workspace object may keep it
 * as theirs alone (`workspaceStore/noteSavers.js`): an AI client they connected, or a bot's own run. Of Context's own
 * clients (`context_...`) only a bot's run counts, so a new one doesn't until it is named here. Not the app, whose saves carry
 * what others typed in the same open note, and which names no client when the control plane makes them; not Tex, its jobs
 * and its scheduled runs (a routine, a dream, a heartbeat), which act on notes and messages other people can write; not a
 * group chat, where others ask; and not a synced table, whose words come from outside.
 */
const OWN_CLIENT = /^(?!context_)|^context_bot_runner_[a-z0-9]/;

export const ownSave = (actor) => typeof actor?.userId === "string" && actor.userId !== "" && typeof actor.clientId === "string" && actor.clientId !== "" && OWN_CLIENT.test(actor.clientId) && actor.groupChat !== true;
