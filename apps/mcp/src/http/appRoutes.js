/**
 * Routes only the Context app's own clients answer to, each checking its
 * client itself: what the egress gate is holding (`approvals.js`, the
 * console's), and what a card in Messages shows (`cards.js`, the card key's).
 * `route.js` resolves the session for them as it does for `/mcp`, with read
 * scope, and lets each take GET. The app's
 * chat with Tex (`appChatDoor.js`, the chat in Tex's Worker) is the third: POST, its own check. Tex in a note's comments
 * (`noteRunDoor.js`, its run in Tex's Worker) is the fourth: a POST run and a GET of the note's log, each with its own check. A data
 * source armed from the app (`data/sync/route.js`) is the fifth: POST, the console's client, an owner or editor.
 * An area's routines as they last ran (`areaRoutinesRoute.js`) is the sixth: POST, the console's client. Tex in a
 * note's mail (`mailRunDoor.js`, its run in Tex's Worker) is the seventh: POST, the texting client's session the texting Worker claimed.
 * A read an installed app's own screens ask for (`appActionRoute.js`) is the eighth: POST, the console's client.
 * A bot's Run and Spend (`botRunner/appRoute.js`) is the ninth: POST, the bot's own person.
 * The live office (`orgLiveRoute.js`) is the tenth: POST, the console's client.
 * A note moved to or from a computer (`moveAcrossRoute.js`) is the eleventh: POST, the console's client.
 */

import { handleApprovals } from "./approvals.js";
import { APP_CHAT_PATH, handleAppChat } from "./appChatDoor.js";
import { NOTE_RUN_PATH, NOTE_RUNS_READ_PATH, handleNoteRun, handleNoteRuns } from "./noteRunDoor.js";
import { MAIL_RUN_PATH, handleMailRun } from "./mailRunDoor.js";
import { CARD_PATHS, handleCards } from "./cards.js";
import { DATA_SYNC_PATH, handleDataSync } from "../data/sync/route.js";
import { AREA_ROUTINES_PATH, handleAreaRoutines } from "./areaRoutinesRoute.js";
import { COMMENTS_PATH, handleComments } from "./commentsRoute.js";
import { APP_ACTION_PATH, handleAppAction } from "./appActionRoute.js";
import { ORG_LIVE_PATH, handleOrgLive } from "./orgLiveRoute.js";
import { BOT_RUN_PATH } from "../botRunner/appRoute.js";
import { handleBotRunDoor } from "../botOrder/doors.js";
import { PROJECT_AUTHORITY_PATH, handleProjectAuthority } from "./projectAuthorityRoute.js";
import { POSITION_MAIL_PATH, handlePositionMail } from "./positionMailRoute.js";
import { MOVE_ACROSS_PATH, handleMoveAcross } from "./moveAcrossRoute.js";
import { actorFor } from "../context/identity.js";

/** Each takes `(request, store, session, path, env)`. */
export const APP_ROUTES = new Map([
  ["/approvals", handleApprovals],
  ...CARD_PATHS.map((path) => [path, handleCards]),
  // The app's chat with Tex, the console's client for its owner (`appChatDoor.js`, the chat in Tex's Worker): POST, which the handler checks.
  [APP_CHAT_PATH, handleAppChat],
  // Tex in a note's comments, the console's client for its owner (`noteRunDoor.js`, its run in Tex's Worker): a POST run, and the note's log.
  [NOTE_RUN_PATH, handleNoteRun],
  [NOTE_RUNS_READ_PATH, handleNoteRuns],
  // Tex in a note's mail, the texting client for its owner (`mailRunDoor.js`, its run in Tex's Worker): a POST run the texting Worker makes.
  [MAIL_RUN_PATH, handleMailRun],
  // A "Fetch from a URL" source armed, and its last runs, the console's client for an owner or editor (`data/sync/route.js`): POST.
  [DATA_SYNC_PATH, handleDataSync],
  // An area's routines and its bots' week, the console's client, at the session's clearance (`areaRoutinesRoute.js`): POST.
  [AREA_ROUTINES_PATH, handleAreaRoutines],
  // The comments for the session's person, for the mail page, the console's client (`commentsRoute.js`): POST.
  [COMMENTS_PATH, handleComments],
  // A read an installed app's own screens ask for, one its manifest declares and no tool gives, the console's client (`appActionRoute.js`): POST.
  [APP_ACTION_PATH, handleAppAction],
  // The live office: positions, what each owes, bot status and recent mail, the console's client (`orgLiveRoute.js`): POST.
  [ORG_LIVE_PATH, handleOrgLive],
  [PROJECT_AUTHORITY_PATH, handleProjectAuthority],
  // Mail to a bot's seat from its panel in the office, as the reader's own seat (`positionMailRoute.js`): POST.
  [POSITION_MAIL_PATH, handlePositionMail],
  // A note moved between a workspace on a computer and one in the cloud, the console's client (`moveAcrossRoute.js`): POST.
  [MOVE_ACROSS_PATH, (request, store, session, path, env, ctx) => handleMoveAcross(request, store, session, path, env, ctx)],
  // A bot's Run and Spend in its panel, the bot's own person (`botRunner/appRoute.js`; its run order, `botOrder/doors.js`): POST.
  [
    BOT_RUN_PATH,
    (request, store, session, _path, env) => {
      store.actor = actorFor(session);
      return handleBotRunDoor(request, store, session, env);
    },
  ],
]);
