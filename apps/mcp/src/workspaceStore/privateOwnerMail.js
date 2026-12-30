/** The gate checked the personal grant and its own-folder name. Recheck the
 * unchanged source, private ACL and every participant here on each handoff.
 * A matching display name alone never authenticates the author. */
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { botFolderMail } from "../mail/botPairs.js";
import { isGroupText } from "../mail/botGroups.js";
import { cardIsPrivate } from "./hookClearance.js";
import { linesOf } from "./mailRows/shapes.js";

export function privateOwnerMail(store, card, message) {
  try {
    const proof = message?.mailProof;
    if (!proof?.account || !proof.etag || store.marks?.behind() || message.type !== "mail" || message.others !== undefined) return false;
    const owner = botFolders.cardOwner(card);
    const bot = botFolders.cardMailName(card);
    const path = botFolderMail(message.note);
    if (!path || !owner || owner !== message.from || "@" + path.name !== owner ||
        path.folder !== "bots/" + path.name + "/" + bot || card.path !== path.folder + "/about.md") return false;
    const row = store.rows.byPath(message.note);
    if (!row?.noteId || store.rows.liveNoteIdCount(row.noteId) !== 1 || !cardIsPrivate(store, row.path) ||
        row.storageKey !== "notes/" + row.noteId + ".md") return false;
    const object = store.objects.get(row.storageKey);
    if (!object?.body || object.etag !== proof.etag) return false;
    const text = new TextDecoder().decode(object.body);
    if (isGroupText(text)) return false;
    const { events, ids } = linesOf(text);
    const origin = events.find(line => ids.has(line) && row.noteId + ":" + ids.get(line) === message.mailOriginId);
    if (!origin || origin.from !== owner || origin.to !== bot || origin.thread !== message.thread) return false;
    return events.every(line => (line.from === owner || line.from === bot) &&
      !line.also?.length && !line.asks && (line.kind === "joined" ||
        (line.kind === "mail" && line.to === (line.from === owner ? bot : owner))));
  } catch {
    return false;
  }
}
