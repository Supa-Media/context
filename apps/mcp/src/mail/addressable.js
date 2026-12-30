/**
 * Who a line may go to: everyone in the note's mail now, and anyone who has sent mail here (Tex sends without joining),
 * except a name whose newest line is its leave: a name that left is written to no more.
 */
export function addressable(events) {
  const last = new Map();
  for (const event of Array.isArray(events) ? events : []) if (event?.kind === "joined" || event?.kind === "mail" || event?.kind === "left") last.set(event.from, event.kind);
  return [...last].filter(([, kind]) => kind !== "left").map(([name]) => name);
}
