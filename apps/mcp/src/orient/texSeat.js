/**
 * The line that says Tex is the person's Executive assistant here, or "" (Dev, 2026-12-24). Asked "are you onboarded
 * as my EA", Tex read the roster and `orient { about: "org" }`: neither says it, since Tex holds no bot card and no
 * connection is bound to it, so it searched for over three minutes. Said in the third person because the person's own
 * bots read the same answers. Only the caller's own person is named, and the position's note only to who may open it.
 */
import { canSee } from "../privacy/engine.js";
import { speakerOf } from "../tools/notes/botCards.js";
import { texPositionOf, texSeated } from "../tools/notes/personSeat.js";

export async function texSeatLine(store, scope, rules, overrides) {
  const person = speakerOf(store);
  if (person === "" || scope === "public") return "";
  try {
    // The position first: it makes Tex the assistant whether or not `CONTEXT_DELEGATE_SEAT` names this person, as the
    // workspace object reads it (`workspaceStore/texAssistant.js`). That setting only covers `delegate: Tex` on a card.
    const seat = await texPositionOf(store, person);
    if (seat === null && !(await texSeated(store, person))) return "";
    const seen = seat !== null && typeof seat.path === "string" && canSee(seat.path, scope, rules, overrides);
    const where = seen ? `, in the position ${seat.title ? `${seat.title} (${seat.id})` : seat.id}: \`${seat.path}\`` : "";
    return `Tex is ${person}'s executive assistant in this workspace${where}. Their asks there are Tex's to go through with them: manage { action: "asks", args: { op: "list" } }.`;
  } catch {
    return "";
  }
}
