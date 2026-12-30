import { assistantWithPower } from "../../projects/assistantPowers.js";

// Only the authenticated person's own preference. Bind to both seats and both
// holders so changing the org chart cannot transfer consent to a replacement.
export function delegates(sql, chart, now, change = null) {
  sql.exec("CREATE TABLE IF NOT EXISTS ws_ask_delegates (person TEXT PRIMARY KEY, seat TEXT, assistant TEXT, bot TEXT)");
  const seats = chart.seats.map(s => ({ ...s, parent: s.parent ?? null, areas: s.areas ?? [] }));
  const current = (seat) => assistantWithPower(seats, chart.links ?? [], seat.id, "mail", now);
  if (change) {
    const { by, to } = change;
    if (!to) {
      sql.exec("DELETE FROM ws_ask_delegates WHERE person = ?", by);
      return { ok: true, on: false };
    }
    const mine = seats.filter(s => s.kind === "human" && s.actor === by && !s.tex && current(s)?.actor === to);
    if (mine.length !== 1) return { ok: false, error: "assistant" };
    sql.exec("INSERT OR REPLACE INTO ws_ask_delegates VALUES (?, ?, ?, ?)", by, mine[0].id, current(mine[0]).id, to);
    return { ok: true, on: true, bot: to };
  }
  const allowed = [];
  const people = seats.filter(s => s.kind === "human" && s.actor).map(s => s.actor);
  for (const row of sql.exec("SELECT person, seat, assistant, bot FROM ws_ask_delegates WHERE person IN (SELECT value FROM json_each(?))", JSON.stringify(people)).toArray()) {
    const seat = seats.find(s => s.id === row.seat && s.kind === "human" && s.actor === row.person && !s.tex);
    const ea = seat && current(seat);
    if (ea && ea.id === row.assistant && ea.actor === row.bot) allowed.push({ seat: row.seat, bot: row.bot });
  }
  return allowed;
}
