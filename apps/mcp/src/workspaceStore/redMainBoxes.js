/**
 * The mailbox of the bot that holds each position asked, for the red-main mail (`redMain/door.js`): its own folder's
 * `mail/red-main.md`, as a routed bug report's is (`bugRoutes.js`). Read from the org chart each time, so a new holder
 * is reached at once. A position held by a person, by Tex or by nobody, and one that isn't there, answers null: this
 * mail goes to bots only.
 */

import { HOMES } from "./api.js";
import { chart } from "./positionMail.js";

export const RED_MAIN_SENDER = "red-main";
const POSITION = /^pos-[1-9]\d{0,8}$/;

/** `{[position]: {path, to} | null}` for up to thirty positions. */
export function redMainBoxes(sql, bots, positions) {
  const seats = chart(sql).seats;
  const boxes = {};
  for (const id of (Array.isArray(positions) ? positions : []).slice(0, 30)) {
    if (typeof id !== "string" || !POSITION.test(id)) continue;
    const found = seats.filter((seat) => seat.id === id);
    const seat = found.length === 1 ? found[0] : null;
    const card = seat?.kind === "bot" && typeof seat.actor === "string" && seat.actor !== "" ? bots.cardOfMail(seat.actor) : null;
    boxes[id] = card ? { path: `${card.folder}/mail/${RED_MAIN_SENDER}.md`, to: seat.actor } : null;
  }
  return boxes;
}

/** `ws.redmain.boxes`: not served by an object that isn't its workspace's home yet. */
export function serveRedMainBoxes(store, positions) {
  if (store.areaRoutines?.bots === undefined || store.rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
  return Response.json({ served: true, boxes: redMainBoxes(store.sql, store.areaRoutines.bots, positions) });
}
