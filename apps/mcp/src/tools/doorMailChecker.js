/**
 * THE MAIL CHECKER AT CONTEXT'S DOOR (`tools/emailGate.js`; `docs/decisions/texting-assistant/tex-service.md`).
 *
 * In-process, `/agent` builds the checker for a texted turn from the chat's turns and the person's text
 * (`Supa-Media/tex:tex/gateway/agent/mailChecker.js`, `session.mailChecker`), and `emailGate.js` asks it about each email.
 * Over the `TexMcp` binding every call resolves a fresh session with none, so the door arms Context's own checker
 * here, on what the turn's record kept: the person's words and the chat's last turns, both written once by the inbound
 * handoff, the turns read by Context from the chat's own ledger (`texTurnHistory.js`). Nothing a call sends reaches it:
 * no argument, no `_meta` key, no quoted message. It is shown what the in-process checker is shown
 * (`texContract/mailCheck.cjs`), through Context's own model client (`models/client.js`), as the sharing judge is.
 *
 * Like the in-process one it can stop an email and never send one by itself: the person's yes to the exact copy is
 * what sends (`emailGate.js`). With no model road it says it could not check, and the email is put to them unchecked.
 */

import { DEFAULT_MODEL, askModel, modelConfig } from "../models/client.js";
import { COULD_NOT_RUN, MAIL_CHECK_SYSTEM, NOT_SET_UP, checkerAsk, checkerQuestion, conversationFor, verdictOf } from "../../../../packages/shared/src/texContract/mailCheck.cjs";
import { TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID } from "../../../../packages/shared/src/texContract/texClients.cjs";
import { ledgerWriter } from "../../../../packages/shared/src/texContract/chatLedger.cjs";
import { sessionLedgerPlace } from "./ownWorkspaceSession.js";

/** The question a group's checker reads: the tagger's own line, labelled as each kept turn is (`groupQuestionLine`). */
const askedBy = (asker, question) => (typeof asker === "string" && asker !== "" ? `@${asker}: ${question}` : question);

/**
 * A group's turns as the checker must read them (`agent/groupTurn.js` `checkerHistory`): of each run of the chat's
 * texts only its last, the one Tex answered, so a line somebody typed to the others between two tags never reads to
 * the checker as the person asking for the email. Each keeps its sender's label (`chatTurnsIn`).
 */
const asksOnly = (history) =>
  history
    .map((turn) => (turn.role === "user" ? { ...turn, text: turn.text.split("\n").at(-1) ?? "" } : turn))
    .filter((turn) => turn.text !== "");

/**
 * A checker for the turn the door's record keeps, `egress` being the call's (`texTurn.js` `openTurnFor`): its `turn`,
 * and in a group chat its `group.from`, the tagger the control plane named (`texTurnMarks.js`). Null
 * when it has no words of the person's to read (a routine's note, no words kept) or the grant is no texting one.
 * `fetchImpl` is a seam for tests.
 */
export function doorMailCheckerFor(session, env, egress, { fetchImpl } = {}) {
  const turn = egress?.turn;
  if (session?.actorClientId !== TEXTS_CLIENT_ID && session?.actorClientId !== TEXTS_GROUP_CLIENT_ID) return null;
  if (typeof turn?.question !== "string" || turn.question === "") return null;
  const group = session.actorClientId === TEXTS_GROUP_CLIENT_ID;
  // A 👍's text goes with the words it was on, as the handoff kept them (`texTurnMarks.js` `tappedOf`).
  const tapped = turn.tapped !== null && typeof turn.tapped === "object" ? { tapback: turn.tapped.how, words: turn.tapped.words } : null;
  const question = checkerQuestion(turn.question, tapped);
  const history = Array.isArray(turn.history) ? turn.history : [];
  const conversation = group ? conversationFor(asksOnly(history), askedBy(egress.group?.from, question)) : conversationFor(history, question);
  const config = modelConfig(env);
  return async (email) => {
    if (!config) return { ...NOT_SET_UP };
    try {
      const answer = await askModel(
        { model: DEFAULT_MODEL, system: MAIL_CHECK_SYSTEM, user: checkerAsk(conversation, email), maxTokens: 800, effort: "low" },
        config,
        { metadata: { feature: "mail-checker", workspace: String(session.workspaceId ?? "") }, fetchImpl },
      );
      return verdictOf(answer?.text);
    } catch {
      return { ...COULD_NOT_RUN };
    }
  };
}

/**
 * Arm the door's checker on `session` for this call's turn, unless one is already there, and the chat's ledger the
 * email gate writes its verdict lines to (`texContract/mailEntries.cjs` `recordMail`), as `/agent`'s turn writer is
 * (`agent/workEntries.js` `chatLedger`). Answers what to wait for before the call's answer goes back: the ledger's
 * writes, which never throw.
 */
export function armDoorMailChecker(session, env, turn, store, meta) {
  if (typeof session?.mailChecker === "function") return () => Promise.resolve();
  const checker = doorMailCheckerFor(session, env, turn?.egress);
  if (checker === null) return () => Promise.resolve();
  session.mailChecker = checker;
  const place = sessionLedgerPlace(session);
  if (session.ledger !== undefined || place === null || typeof store?.texLedger !== "function") return () => Promise.resolve();
  const writer = ledgerWriter(store.texLedger(place.owner.chat ?? null) ?? null, place.chat);
  if (writer === null) return () => Promise.resolve();
  session.ledger = writer;
  session.ledgerWork = { turn: typeof meta?.turn === "string" ? meta.turn : null, from: session.actorClientId === TEXTS_GROUP_CLIENT_ID ? "the group" : "your texts" };
  return () => writer.flush();
}
