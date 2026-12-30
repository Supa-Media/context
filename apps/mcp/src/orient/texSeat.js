/**
 * The line that says Tex is the person's Executive assistant here, or "" (Dev, 2026-12-24). Asked "are you onboarded
 * as my EA", Tex read the roster and `orient { about: "org" }`: neither says it, since Tex holds no bot card and no
 * connection is bound to it, so it searched for over three minutes. Said in the third person because the person's own
 * bots read the same answers. Only the caller's own person is named, and never to a group chat.
 *
 * Read from the position notes this caller may open, never the org chart (`store.mailPositionChart`): the chart refuses
 * a Tex grant and is laid only on the workspace a request opened in, so Tex, which asks from its person's own workspace
 * about a shared one, would never be told (found on a preview, 2026-12-24). A position note it may not open says nothing.
 */
import { canSee } from "../privacy/engine.js";
import { isPositionNotePath, POSITIONS_ROOT, preferFolders } from "../organization/positionPaths.js";
import { positionsFromNotes } from "../organization/positionsFromNotes.js";
import { speakerOf, speakersOf } from "../tools/notes/botCards.js";
import { texSeated } from "../tools/notes/personSeat.js";
import { factProps } from "../tree/facts.js";
import { folderEntries } from "../tree/level.js";
import { withTexSeats } from "../workspaceStore/orgChart.js";

/** The position Tex holds straight under one of the person's own (`workspaceStore/texAssistant.js` rule), or null. */
async function texPosition(store, sees) {
  const listed = (await folderEntries(store, POSITIONS_ROOT, { depth: 1 })).map(({ key }) => key);
  const paths = preferFolders(listed.filter((path) => isPositionNotePath(path) && sees(path)));
  const facts = paths.length === 0 ? null : await factProps(store, paths);
  const notes = paths.map((path) => ({ path, properties: facts?.get(path)?.props?.properties })).filter((note) => note.properties);
  const seats = withTexSeats(positionsFromNotes(notes, [], true).positions);
  const names = new Set(speakersOf(store));
  const mine = new Set(seats.filter((seat) => seat.kind === "human" && seat.tex !== true && names.has(String(seat.handle ?? "").toLowerCase())).map((seat) => seat.id));
  return seats.find((seat) => seat.tex === true && mine.has(seat.parent)) ?? null;
}

export async function texSeatLine(store, scope, rules, overrides) {
  const person = speakerOf(store);
  if (person === "" || scope === "public" || store.actor.groupChat === true) return "";
  try {
    const seat = await texPosition(store, (path) => canSee(path, scope, rules, overrides)).catch(() => null);
    // `delegate: Tex` on their person card seats it too, while `CONTEXT_DELEGATE_SEAT` covers them.
    if (seat === null && !(await texSeated(store, person))) return "";
    const where = seat === null ? "" : `, in the position ${seat.title} (${seat.id}): \`${seat.path}\``;
    return `Tex is ${person}'s executive assistant in this workspace${where}. Their asks there are Tex's to go through with them: manage { action: "asks", args: { op: "list" } }.`;
  } catch {
    return "";
  }
}
