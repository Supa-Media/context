/**
 * `tex_ledger` for a bot's own run: the bot's chats, in the bot's own store (`botStore.js`, SUPA-367), and nothing else.
 *
 * Which bot is read from the grant alone (`context_bot_runner_<bot>`, one client a bot), never from the call, so one
 * bot cannot name another's. The workspace's object turns that name into the bot's id, and only where the grant's
 * person is the bot's own person (`workspaceStore/botStores.js`). A bot's grant never reaches its person's own chat with
 * Tex, nor a group's, whatever it asks.
 *
 * `open` answers `{methods: ["append", "read"], keeps: true}`, or `{methods: null, keeps: false}` where the bot has no
 * store here: `bots.on-tex` is off for its person, this deployment binds none, or the workspace's notes are not in its
 * object. Two chats are kept: what was said, and its threads.
 */

import { ONE_TO_ONE_CHAT } from "../../../../packages/shared/src/texContract/chatLedger.cjs";
import { THREADS_SUFFIX } from "../../../../packages/shared/src/texContract/threadsFold.cjs";
import { flagOn } from "../flags.js";
import { objectReader } from "../store/objectLookup.js";
import { speakersOf } from "./notes/botCards.js";

const RUN_CLIENT = /^context_bot_runner_([a-z0-9][a-z0-9-]{0,39})$/;
/** The ledger ops a bot's run has (`texLedger.js`). */
export const BOT_LEDGER_OPS = Object.freeze(["open", "append", "read", "read_many"]);
const CHATS = Object.freeze([ONE_TO_ONE_CHAT, `${ONE_TO_ONE_CHAT}${THREADS_SUFFIX}`]);

/** The mail name of the bot whose run this session is, or null for anyone else. */
export function runningBot(session) {
  return RUN_CLIENT.exec(session?.actorClientId ?? "")?.[1] ?? null;
}

/** Whether a bot may name `chat`. */
export const isBotChat = (chat) => CHATS.includes(chat);

/** The running bot's own ledger, or null where it has none here. */
export async function botLedgerOf(store, session) {
  const bot = runningBot(session);
  if (bot === null || !flagOn(session, "bots.on-tex") || typeof store?.botLedger !== "function") return null;
  const reader = objectReader(store.objectReading ?? {});
  if (reader === null || reader.judged.audience !== "member" || typeof reader.client.botStores?.open !== "function") return null;
  const answer = await reader.client.botStores.open({ ...reader.judged, bot, handles: speakersOf(store) });
  if (reader.settledBehind(answer) || answer?.served !== true || typeof answer.bot !== "string") return null;
  return store.botLedger(answer.bot);
}
