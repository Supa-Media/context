/**
 * THE TEXT GATE (`docs/decisions/communications/messages-send.md`). A text from the person's Mac goes out as them and
 * can't be taken back, so none leaves without their yes to that exact text and that exact number, held the way
 * `emailGate.js` holds an email:
 *
 *   1. Only the person's own connection may ask: the owner of a personal workspace on a private grant, never a group
 *      chat (`store.texts`). A routine, a dream or a check-in never may: nobody is there to have asked for it.
 *   2. The Mac is asked first whether it is online, can send, and who the number is. The person is never asked about a
 *      text that would be refused, and reads the name their own Contacts give the number beside the number itself.
 *   3. Every text is held as a pending approval carrying the whole text. No earlier yes, 👍 or preview releases one.
 *
 * The replay of an approved record (`session.egress.approved`) is sent from here (`sendApproved`), and nowhere else.
 */

import { HEARTBEAT_CLIENT_ID } from "../../../../packages/shared/src/texContract/texClients.cjs";
import { macState } from "../communications/macLink.js";
import { ALREADY_ASKED, callKey, createPending, findPending, shownBefore, takeDone } from "./approvals.js";
import { emailCaller } from "./emailGate.js";
import { heldFacts, okFromOf } from "./heldFacts.js";
import { namesOwnAccount } from "./ownAccountTarget.js";
import { toolError } from "./results.js";
import { CHECK_OP, REFUSED, SEND_OP, SEND_TEXT_TOOL, checkSend, nameOf, readText, refusedText, sendApproved, textCopy, textSummary } from "./sendText.js";

export { SEND_TEXT_TOOL };

export async function sendTextGate(supplied, { store, session, target }) {
  const approved = session.egress?.approved === true;
  if (!namesOwnAccount(session, target)) {
    return toolError("Not sent: send_text sends only as the person, from their own Mac, never from another workspace. Leave context out.");
  }
  if (approved) {
    const { record } = session.egress;
    // The approval of exactly this call, and nothing else that was approved.
    return record?.tool === SEND_TEXT_TOOL && record.key === callKey(SEND_TEXT_TOOL, supplied) ? await sendApproved(store, record) : toolError(REFUSED.unavailable);
  }
  const read = readText(supplied);
  if (read.error) return toolError(`Not sent: ${read.error}`);
  const userId = session.actorUserId;

  // A connected AI calling again after the person approved it in the app.
  const released = await takeDone(store, { name: SEND_TEXT_TOOL, args: supplied, userId, clientId: session.actorClientId });
  if (released) return released;
  if (!store?.texts || emailCaller(session.actorClientId) === null || session.actorClientId === HEARTBEAT_CLIENT_ID) {
    return toolError("Not sent: this connection may not text as the person. Give them the words to send themselves.");
  }

  const texting = session.egress?.texting === true;
  const ledger = session.egress?.ledger ?? null;
  // One text per texted ask: one yes sends exactly what was read.
  if (texting && ledger?.asked.some((asked) => asked.tool === SEND_TEXT_TOOL && asked.key !== callKey(SEND_TEXT_TOOL, supplied))) {
    return toolError("Not sent: one text at a time. Ask about this one after the person answers.");
  }

  const mac = await macState(store).catch(() => null);
  if (mac?.online !== true) return toolError(REFUSED.offline);
  if (!mac.macs.some(({ ops }) => ops.includes(SEND_OP) && ops.includes(CHECK_OP))) return toolError(REFUSED.outdated);
  const checked = await checkSend(store, read.text.to, null);
  if (checked?.ok !== true) return toolError(refusedText(checked));

  const existing = await findPending(store, { name: SEND_TEXT_TOOL, args: supplied, userId });
  if (texting && shownBefore(existing)) return toolError(ALREADY_ASKED);
  const name = nameOf(checked.value?.name);
  const device = typeof checked.device === "string" ? checked.device : null;
  // Of two Macs, the one that answered is the one named and the one that sends.
  const from = mac.macs.find((each) => each.device === device)?.name ?? mac.name;
  const record =
    existing?.record ??
    (await createPending(store, {
      name: SEND_TEXT_TOOL,
      args: supplied,
      actor: store.actor,
      tier: session.scope,
      scopes: session.scopes,
      widening: { summary: textSummary(read.text.to, name), audience: "outside" },
      detail: textCopy(read.text, { name, service: checked.value?.service, mac: nameOf(from) }),
      workspaceId: target.workspaceId,
      // The yes is for this name at this number, from this Mac (`sendApproved`).
      facts: { name, device },
      texting,
      armed: false, // armed by `textedAsk` once the ask goes out whole
    }));
  if (record === null) return toolError("Not sent: the person has too many things waiting for their OK. Ask them to clear some first.");
  if (ledger && !ledger.asked.some((asked) => asked.id === record.id)) ledger.asked.push(record);
  // Texted: the facts, and Tex's own answer is the ask (`heldFacts.js`).
  if (texting) return heldFacts({ copy: record.detail ?? null, what: record.summary ?? null, okFrom: okFromOf(session) });
  return {
    ...toolError(
      "Waiting for the person, and nothing failed: they must approve this exact text in the Context app, while their Mac is online. " +
        "Once they have, call send_text again with exactly the same arguments and you will be told what became of it.",
    ),
    held: true,
  };
}
