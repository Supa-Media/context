/** An area's lines as its side panel says and writes them. */
import type { Seat, SeatEdit } from "../areaSeat";

/** The seat as an edit, with one change laid over it. */
export function editOf(seat: Seat, patch: Partial<SeatEdit>): SeatEdit {
  return { owner: seat.ownOwner, delegate: seat.delegate, modes: seat.modes, metrics: seat.metrics, approvals: seat.approvals, ...patch };
}

/** The when of "Stripe + Cloudflare · last row 1h ago", as a sentence after the panel's: its sources are said before it. */
export function sourceSentence(source: string): string {
  const when = source.split(" · ").find((part) => part.startsWith("last row "));
  return when === undefined ? "" : ` ${when.charAt(0).toUpperCase()}${when.slice(1)}.`;
}

/** A metric's time range in words, for the panel: "7d" → "the last 7 days", "MTD" → "this month so far". */
export function periodWords(period: string): string {
  const days = /^(\d+)d$/i.exec(period);
  if (days !== null) return days[1] === "1" ? "the last day" : `the last ${days[1]} days`;
  const hours = /^(\d+)h$/i.exec(period);
  if (hours !== null) return `the last ${hours[1]} hours`;
  const known: Record<string, string> = { mtd: "this month so far", now: "right now", today: "today" };
  return known[period.toLowerCase()] ?? period;
}
