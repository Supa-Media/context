/**
 * Whose chats Agent Mail lists under "Your people": who the reader reports to, who reports to the same position, and who
 * reports to them, worked out from the org chart (Seyi, 2026-12-23: "instead of directs, we should show peoples peers,
 * and bosses as well").
 *
 * - A boss is the nearest position above one of the reader's that somebody holds: a vacant one is passed over.
 * - A peer is held and reports straight to the same position. Two positions with nothing above them are not peers.
 * - Someone who is two of these is the closer one: a direct first, then a boss.
 * - A position Tex holds is worked by the person above it (`orgChart.js` `withTexSeats`), so it is nobody's boss or peer.
 */

export const YOUR_PEOPLE = Object.freeze(["bosses", "peers", "directs"]);

const held = (seat) => typeof seat?.actor === "string" && seat.actor !== "" && seat.tex !== true;

/**
 * `Map` of position id → `{ section, own }`, `own` being the reader's position that one is a boss, a peer or a direct of.
 *
 * @param {object[]} seats the chart's
 * @param {Set<string>} mine the ids the reader holds
 * @param {Set<string>} directs the ids that report to one of those
 */
export function yourPeople(seats, mine, directs) {
  const byId = new Map(seats.map((seat) => [seat.id, seat]));
  const yours = new Map();
  const put = (id, section, own) => {
    if (!mine.has(id) && !yours.has(id)) yours.set(id, { section, own });
  };
  for (const id of directs) put(id, "directs", byId.get(id).parent);
  const own = seats.filter((seat) => mine.has(seat.id) && seat.tex !== true);
  for (const { id, parent } of own) {
    let above = byId.get(parent);
    for (let hops = 0; above !== undefined && !held(above) && hops < seats.length; hops += 1) above = byId.get(above.parent);
    if (held(above)) put(above.id, "bosses", id);
  }
  for (const { id, parent } of own) {
    if (!byId.has(parent)) continue;
    for (const seat of seats) if (seat.parent === parent && held(seat)) put(seat.id, "peers", id);
  }
  return yours;
}
