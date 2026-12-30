import { assistantWithPower } from "../../organization/assistantPowers.js";

// Only the authenticated person's own preference. Bind to both seats and both
// holders so changing the org chart cannot transfer consent to a replacement.
export function delegates(sql, chart, now, bots, change = null) {
  sql.exec("CREATE TABLE IF NOT EXISTS ws_ask_delegates (person TEXT PRIMARY KEY, seat TEXT, assistant TEXT, bot TEXT)");
  const seats = chart.seats.map(s => ({ ...s, parent: s.parent ?? null, areas: s.areas ?? [] }));
  function current(seat, explain = () => {}) {
    const links = chart.links ?? [];
    const assigned = assistantWithPower(seats, links, seat.id, "mail", now);
    if (assigned) return assigned;
    // Some people still assign their EA on their person card. The mail
    // directory checks the seat switch and bot ownership. Never use this
    // fallback to revive an expired, revoked or conflicting chart grant.
    explain("assignment");
    if (!seat.handle || links.some(link => link.powers?.includes("mail") &&
      seats.some(s => s.id === link.to && s.actor === seat.actor))) return null;
    explain("card");
    const mail = bots?.seatOf?.(seat.handle);
    if (!mail || mail === "tex") return null;
    explain("position");
    const matching = seats.filter(s => s.kind === "bot" && s.actor === mail);
    // The same bot can hold an unrelated position in another department.
    // Only a unique direct report can disambiguate a person-card assignment.
    if (matching.length === 1) return matching[0];
    if (matching.length) explain("reports");
    const direct = matching.filter(s => s.parent === seat.id);
    return direct.length === 1 ? direct[0] : null;
  }
  if (change) {
    const { by, to } = change;
    if (!to) {
      sql.exec("DELETE FROM ws_ask_delegates WHERE person = ?", by);
      return { ok: true, on: false };
    }
    const held = seats.filter(s => s.kind === "human" && s.actor === by && !s.tex);
    let reason = "assistant";
    const mine = held.filter(s => {
      const target = current(s, value => { reason = value; });
      if (target) reason = "assistant";
      return target?.actor === to;
    });
    if (mine.length !== 1) return { ok: false, error: !held.length ? "holder" : held.length === 1 ? reason : "assistant" };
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

// An interactive connection can be revoked independently of the EA. The grant
// identifier is supplied by the gateway, never passed as a tool argument.
export function connectionPreference(sql, { by, ref, as }) {
  if (!ref || typeof ref !== "string" || !["enable", "disable", "check"].includes(as)) return { ok: false };
  sql.exec("CREATE TABLE IF NOT EXISTS ws_ask_connections (person TEXT, connection_id TEXT, PRIMARY KEY (person, connection_id))");
  if (as === "enable") sql.exec("INSERT OR IGNORE INTO ws_ask_connections VALUES (?, ?)", by, ref);
  if (as === "disable") sql.exec("DELETE FROM ws_ask_connections WHERE person = ? AND connection_id = ?", by, ref);
  return { ok: true, on: sql.exec("SELECT 1 FROM ws_ask_connections WHERE person = ? AND connection_id = ?", by, ref).toArray().length === 1 };
}
