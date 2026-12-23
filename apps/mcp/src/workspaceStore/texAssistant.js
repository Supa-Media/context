/**
 * Tex as a person's Executive assistant, from the org chart (SUPA-292). Seyi, 2026-12-23: "Tex should be able to be my EA
 * and figure out my asks if I give it that position".
 *
 * Giving Tex the position is one edit of its note: `actor: tex`. Where that position reports straight to one a person
 * holds, Tex is that person's assistant, whatever bot their card's `delegate:` still names; a position further down is
 * not their assistant's, though its mail is still theirs (`orgChart.js` `withTexSeats`). It is safe from any hand that
 * may edit the chart: Tex reaches only what its own person already does.
 */
import { orgChart } from "./orgChart.js";
import { handlesKept } from "./mailRows/sameChat.js";

/** Whether Tex holds a position reporting straight to one `handle` (`@ada`) holds. */
export function texSitsFor(sql, handle) {
  let seats;
  try {
    ({ seats } = orgChart(sql));
  } catch {
    return false;
  }
  const texSeats = seats.filter((seat) => seat.tex === true);
  if (texSeats.length === 0) return false;
  const who = String(handle).toLowerCase();
  const accounts = new Set(handlesKept(sql).filter((each) => each.handle.toLowerCase() === who).map((each) => each.account));
  return texSeats.some(({ parent }) => {
    const above = seats.find((seat) => seat.id === parent);
    return above?.kind === "human" && above.tex !== true && (String(above.handle ?? "").toLowerCase() === who || accounts.has(above.actor));
  });
}
