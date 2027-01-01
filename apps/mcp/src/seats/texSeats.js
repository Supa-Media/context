// Pure: the chart as it is read for mail and asks, in the gateway and in the workspace object.

/**
 * A position Tex holds is worked by the person above it (Seyi, 2026-12-23: "Tex should be able to be my EA and figure
 * out my asks if I give it that position"). Tex is each person's own app and never a bot that checks in, so `actor: tex`
 * read as a bot's lost every ask sent there. The seat answers as the nearest person it reports up to, marked `tex`: what
 * reaches it is that person's, for their Tex to go through (`texAssistant.js`). With nobody above, it is as written.
 */
export function withTexSeats(seats) {
  const byId = new Map(seats.map((seat) => [seat.id, seat]));
  return seats.map((seat) => {
    if (seat.kind !== "bot" || String(seat.actor ?? "").toLowerCase() !== "tex") return seat;
    let above = byId.get(seat.parent);
    for (let hops = 0; above && !(above.kind === "human" && above.actor) && hops < seats.length; hops += 1) above = byId.get(above.parent);
    if (!(above?.kind === "human" && above.actor)) return seat;
    return { ...seat, kind: "human", actor: above.actor, tex: true, ...(above.handle ? { handle: above.handle } : {}) };
  });
}
