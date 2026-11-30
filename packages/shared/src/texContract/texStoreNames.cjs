/**
 * Names both sides of the Tex store read: what a person's texted turn's desk reads from their chat's ledger
 * (`apps/mcp/src/texStore/desk.js`) and the history and conversations files a chat's Tex object answers as views of
 * its ledger (`apps/mcp/src/texStore/historyView.js`). Both of those re-export them; Tex's code reads them here.
 */

/** A person's one-to-one chat with Tex is one ledger, whichever line they text on, as their history record is. */
const ONE_TO_ONE_CHAT = "texts";
/** The reads whose arguments a slim read keeps: where a page, search or note came from, for the reads index (`agent/readsIndex.js` `INDEXED_READS`). */
const READ_ARGS_KEPT = Object.freeze(["open_page", "search_web", "browse", "read_note", "read_notes"]);
/**
 * The newest page of the person's one-to-one chat's ledger, slim, that the
 * desk answers beside the record (`agent/ledgerHistory.js`): the whole chat a
 * texted turn is shown, in the same call.
 */
const DESK_LEDGER = Object.freeze({ chat: ONE_TO_ONE_CHAT, options: Object.freeze({ before: Number.MAX_SAFE_INTEGER, kinds: Object.freeze(["text", "note", "tool", "reply", "day"]), limit: 2_000, slim: true, keepArgs: READ_ARGS_KEPT }) });

/** What the object keeps under the history file's key: this, and nothing of the chat. */
const HISTORY_VIEW_MARKER = '{"tex-history-view":1}';
/** The file's name, in a person's `tex/` and in each group chat's home. */
const HISTORY_FILE = "history.ledger.json";
/** The chat's conversations, as a second view beside it (`historyView.js`). */
const CONVERSATIONS_FILE = "conversations.ledger.json";
const CONVERSATIONS_VIEW_MARKER = '{"tex-conversations-view":1}';

module.exports = { ONE_TO_ONE_CHAT, READ_ARGS_KEPT, DESK_LEDGER, HISTORY_VIEW_MARKER, HISTORY_FILE, CONVERSATIONS_FILE, CONVERSATIONS_VIEW_MARKER };
