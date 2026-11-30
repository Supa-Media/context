/**
 * THE CHAT'S LAST TURNS FOR A TURN OVER TEX'S MCP DOOR (`tools/texTurn.js`; `docs/decisions/texting-assistant/tex-service.md`).
 *
 * In-process, `/agent` hands the sharing judge and the Mail checker the chat's recent turns beside the person's text
 * (`readTheHistory.js`: `session.egress.turn = { history, question }`, `mailCheckerFor({ history, question })`), and
 * reads a typed yes against Tex's last offer in them. Over the door each call resolves a fresh session, so the inbound
 * handoff that keeps the person's words (`tex_turn` op `open` with `words`) keeps these too: read here, from the chat's
 * own ledger in Context's Tex store, at that one write. A call never sends them, nor does the handoff: `words` carries
 * only the text, its sender and a tapback (`texTurnWords.js` `wordsOf`), so no argument, `_meta` key or quoted message
 * reaches what the judge or the checker reads as the chat.
 */

import { ledgerPlace } from "../../../../packages/shared/src/texContract/chatLedger.cjs";
import { chatTurnsIn } from "../../../../packages/shared/src/texContract/turnWords.cjs";

/** The newest ledger entries read: enough for twelve turns of a busy chat, in one read. */
const READ_ENTRIES = 200;

/**
 * The session's chat's last turns before this one (`chatTurnsIn`), each text in a group chat labelled with its
 * sender. Empty when the session keeps no ledger or it can't be read: then the judge and the checker read the text
 * alone, as they did before.
 */
export async function chatHistoryFor(store, session) {
  const place = ledgerPlace(session);
  if (place === null || typeof store?.texLedger !== "function") return [];
  try {
    const ledger = store.texLedger(place.owner.chat ?? null);
    if (ledger === null || typeof ledger?.read !== "function") return [];
    const read = await ledger.read(place.chat, { before: Number.MAX_SAFE_INTEGER, kinds: ["text", "note", "reply"], limit: READ_ENTRIES, slim: true });
    return chatTurnsIn(Array.isArray(read?.entries) ? read.entries : [], { group: place.owner.chat !== undefined });
  } catch {
    return [];
  }
}
