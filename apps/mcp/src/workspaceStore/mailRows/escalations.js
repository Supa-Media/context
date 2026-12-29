/**
 * An open ask is its own queue entry. Read the same clock from the original
 * obligation (or waiting turn) in every inbox. No copies, wakes or model calls.
 * Re-evaluate the current chart so former managers never retain access.
 */
const DAY = 24 * 60 * 60 * 1000;

export function escalation(reader, seat, since, now, clock) {
  if (!seat || !Number.isSafeInteger(since)) return [];
  const seats = reader.byPosition ??= new Map(reader.seats.map((s) => [s.id, s]));
  const chain = [seat];
  const visited = new Set([seat.id]);
  const people = new Set(seat.actor ? [seat.actor] : []);
  let next = seat;
  while (true) {
    next = seats.get(next.parent);
    if (!next || visited.has(next.id)) break;
    visited.add(next.id);
    if (!next.actor || people.has(next.actor)) continue;
    const due = since + chain.length * DAY;
    if (due > now) {
      if (clock) clock.nextEscalation = Math.min(clock.nextEscalation ?? due, due);
      break;
    }
    people.add(next.actor);
    chain.push(next);
  }
  return chain.length > 1 ? chain : [];
}

export const reached = (reader, chain) => chain.some((seat, i) => i > 0 && reader.mine.has(seat.id));

// The page and its counts share this filter before sorting and pagination.
// Keep the broader team lookup for tools that explicitly request the org list.
export function inboxQueue(ctx, found, now) {
  return found.filter((each) => {
    const chain = escalation(ctx.reader, each.seat, each.at, now, ctx.page ? ctx : null);
    if (each.section !== 0 && !reached(ctx.reader, chain)) return !ctx.page;
    if (chain.length) each.chain = chain;
    return true;
  });
}

// Never pass raw actors (which may be account IDs) or private position names.
export function chainNames(ctx, chain) {
  return chain.map((seat) => {
    if (!ctx.judge.sees({ path: seat.path })) return "Private position";
    ctx.reader.titled.add(seat.path);
    return ctx.reader.describe(seat.id).name;
  });
}
