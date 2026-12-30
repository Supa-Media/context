/**
 * How close each bot seat is to a person, from 0 to 1 (Dev, 2026-12-23: a specialist's worth "depends on how well they
 * are relaying the wants and vision of the human, how frequently they talk to humans").
 *
 * Every message from a person closes part of the distance that is left, and it opens again with time, so a seat that
 * hears from someone daily stays near 1 and one nobody writes to falls to the floor. How often people write to each
 * seat is counted from real mail (`PEOPLE_WRITE` in `org.mjs`).
 */
import { HOUR } from "../../../apps/mcp/src/organization/orgSim/engine.js";
import { seeded } from "./clock.mjs";
import { CLOSENESS, PEOPLE_WRITE } from "./org.mjs";

const DAY = 24 * HOUR;

/** The person a seat answers to: the nearest one above it. */
export function personOf(positions, seat) {
  const by = new Map(positions.map((each) => [each.id, each]));
  let at = by.get(seat);
  while (at && at.kind !== "human") at = by.get(at.parent);
  return at ?? null;
}

/** People's messages to seats over `days` days: `[{ at, seat, person }]`, in order. */
export function messagesOf({ seed, start, days, positions }) {
  const random = seeded(seed * 6151 + 3);
  const messages = [];
  for (let day = 0; day < days; day += 1) {
    for (const [seat, { days: share, messages: count }] of Object.entries(PEOPLE_WRITE)) {
      if (!random.chance(share)) continue;
      for (let i = 0; i < count; i += 1) messages.push({ at: start + day * DAY + random.whole(8 * HOUR, 23 * HOUR - 1), seat, person: personOf(positions, seat).id });
    }
  }
  return messages.sort((a, b) => a.at - b.at);
}

/** Follows every seat's closeness through `contacts`, which may be added to as time goes on. */
export class Closeness {
  #seats = new Map();

  constructor(contacts = []) {
    for (const contact of contacts) this.add(contact);
  }

  add({ at, seat }) {
    this.#seats.set(seat, [...(this.#seats.get(seat) ?? []), at].sort((a, b) => a - b));
  }

  /** `{ factor, heardAt }` for a seat at a moment; `heardAt` is null when no person ever wrote to it. */
  at(seat, moment) {
    let [near, last] = [0, null];
    for (const at of this.#seats.get(seat) ?? []) {
      if (at > moment) break;
      near = last === null ? 0 : near * 0.5 ** ((at - last) / (CLOSENESS.halfLifeDays * DAY));
      near += (1 - near) * CLOSENESS.gain;
      last = at;
    }
    if (last !== null) near *= 0.5 ** ((moment - last) / (CLOSENESS.halfLifeDays * DAY));
    return { factor: Math.max(CLOSENESS.floor, near), heardAt: last };
  }
}
