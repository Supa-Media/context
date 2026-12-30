/**
 * The texting clients, as the control plane names them, and how long a texting token lives.
 *
 * The gateway's routing and Tex both compare a session's client against these, so they are one copy for both.
 * `machines/reach.js` and `workspaceStore/personTexting.js` re-export them.
 */

/** The texting client, as the control plane names it (`TEXTS_CLIENT_ID`). */
const TEXTS_CLIENT_ID = "context_texts";
/** The group texting client, kept with the group predicates (`groupSession.cjs`). */
const { TEXTS_GROUP_CLIENT_ID } = require("./groupSession.cjs");
/** How long a texting token lives, as the control plane's `TEXTS_GRANT_TTL_MS`. */
const TEXTING_TOKEN_MS = 15 * 60 * 1000;

/**
 * Tex's background runs' first-party clients, as the control plane names them (`apps/convex/functions/lib/dreams`,
 * `heartbeats`, and the housekeeping loop). Decided by the grant. The gateway's routing tells each run's session by
 * them, and Tex's runs are made under them, so they are one copy for both.
 */
const DREAMS_CLIENT_ID = "context_dreams";
const HEARTBEAT_CLIENT_ID = "context_heartbeat";
const HOUSEKEEPING_CLIENT_ID = "context_housekeeping";

/** Routines' runs' client, as the control plane names it (`apps/convex/functions/lib/routines/model.ts`). */
const ROUTINES_CLIENT_ID = "context_routines";

/**
 * Tex in a note's comments (Dev2, 2026-12-30). The run is on the Context app's grant, and no grant is minted for this
 * id: the gateway puts it on a call that is part of the turn it opened for the person's ask
 * (`apps/mcp/src/tools/noteRunTurn.js`), so what Tex does there is Tex's and never the person's own hand.
 */
const NOTE_RUN_CLIENT_ID = "context_note_run";

/**
 * Tex's own clients: the only connections that may speak in note mail under a roster name (`tex`, `advisor`), joined
 * or not. A client's registered name is text it asserted and never one of these; an AI client that called
 * itself "Tex" signed as the person's Tex and held their Tex's seat on the note.
 */
const TEX_OWN_CLIENT_IDS = Object.freeze([TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID, DREAMS_CLIENT_ID, HEARTBEAT_CLIENT_ID, HOUSEKEEPING_CLIENT_ID, ROUTINES_CLIENT_ID, NOTE_RUN_CLIENT_ID]);

/** The names on every job note besides its jobs (in Tex's repository): Tex and the advisor. */
const MAIL_ROSTER_NAMES = Object.freeze(["tex", "advisor"]);

/** Whether a grant's client is one of Tex's own, by the id the control plane issued. */
function isTexOwnClient(clientId) {
  return typeof clientId === "string" && TEX_OWN_CLIENT_IDS.includes(clientId);
}

module.exports = {
  TEXTS_CLIENT_ID,
  TEXTS_GROUP_CLIENT_ID,
  TEXTING_TOKEN_MS,
  DREAMS_CLIENT_ID,
  HEARTBEAT_CLIENT_ID,
  HOUSEKEEPING_CLIENT_ID,
  ROUTINES_CLIENT_ID,
  NOTE_RUN_CLIENT_ID,
  TEX_OWN_CLIENT_IDS,
  MAIL_ROSTER_NAMES,
  isTexOwnClient,
};
