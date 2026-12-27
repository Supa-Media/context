/**
 * A day as busy as a real fleet's (`pnpm sim --real`), so the estimated tokens can be held beside the real ones. How much
 * work comes, how big it is and how it is shared out were counted in the logs over the four hours in `REAL`; the bots'
 * names, the order and the times are made up. What the bots make of it, how many turns and helpers, is left to the code
 * under test, and `REAL` says what the real ones made of it.
 */
import { seeded } from "./clock.mjs";
import { World } from "./world.mjs";
import { REQUEST_SECONDS } from "./tokens.mjs";

/** Counted on Dec 27, 2026, 11 AM to 3 PM ET, on the kept computer the bots run on. */
export const REAL = Object.freeze({
  hours: 4,
  // Asks a helper was started on.
  asks: 680,
  // The share of asks on one of a bot's few live projects, set so that a helper gets as many asks as a real one did, 1.5.
  together: 0.8,
  projects: 2,
  // Requests a helper makes for one ask: the middle one, and how far they spread (the log of them is a bell curve).
  requests: Object.freeze({ median: 8.2, spread: 1.08, most: 500 }),
  // What the real bots did with them.
  made: Object.freeze({ turns: 910, helpers: 453, turnRequests: 6140, helperRequests: 10010 }),
});

const SONNET = "claude-sonnet-5-6";
const bot = (name, share, engine = "claude-code") => ({ mail: name.toLowerCase(), name, owner: "@nora", model: SONNET, helpers: 10, batch: 2, limit: 100_000, engine, share });
/** Ten made-up bots, each with a made-up share of the asks. Only two things are as in the real fleet: how many bots there
 * are, and that about a third of the asks go to ones on Codex. */
export const REAL_FLEET = Object.freeze([
  bot("Ledger", 0.19), bot("Harbor", 0.17), bot("Quill", 0.15, "codex"), bot("Tinder", 0.13, "codex"), bot("Maple", 0.11),
  bot("Cedar", 0.09), bot("Birch", 0.07, "codex"), bot("Alder", 0.05), bot("Rowan", 0.03), bot("Hazel", 0.01),
]);

/** A number around `median`, spread as `REAL.requests` says. */
function spreadOut(random, { median, spread, most }) {
  const normal = Math.sqrt(-2 * Math.log(1 - random.between(0, 0.999999))) * Math.cos(2 * Math.PI * random.between(0, 1));
  return Math.min(most, Math.max(1, Math.round(median * Math.exp(spread * normal))));
}

/** One ask as big as a real one, between the two bots given. */
export function askOf(random, { from, to }) {
  const requests = spreadOut(random, REAL.requests);
  return { from, to, kind: "work", size: requests > 40 ? "large" : requests > 6 ? "medium" : "small", minutes: (requests * REQUEST_SECONDS) / 60, requests };
}

/** A day of `hours` at the real pace. `load` 0.5 is half as many asks, and `together` the share
 * of them on one of a bot's few live projects, which a helper can be given while it works. */
export function realDay(code, { seed, hours = REAL.hours, load = 1, together = REAL.together, bots = REAL_FLEET, ...options }) {
  const world = new World(code, { seed, bots, ...options });
  const random = seeded(seed * 104_729 + 5);
  const whole = bots.reduce((sum, each) => sum + each.share, 0);
  const pick = () => {
    let left = random.between(0, whole);
    return (bots.find((each) => (left -= each.share) < 0) ?? bots[0]).mail;
  };
  const asks = Math.round((REAL.asks * load * hours) / REAL.hours);
  for (let i = 0; i < asks; i += 1) {
    const to = pick();
    const from = random.pick(bots.filter((each) => each.mail !== to)).mail;
    const ask = { ...askOf(random, { from, to }), ...(random.chance(together) ? { related: true, project: `${to}-shared-${random.whole(1, REAL.projects)}` } : {}) };
    world.clock.at(world.start + random.between(0, hours * 60) * 60_000, () => world.context.send(ask));
  }
  return { world, minutes: hours * 60 };
}

/** What the played fleet did beside what the real one did, for the report. `hours` is all the time played. */
export function realWords({ parts }, hours) {
  const sum = (kinds, key) => Object.entries(parts).filter(([name]) => kinds.includes(name.split(" ")[1])).reduce((all, [, use]) => all + use[key], 0);
  const chats = ["turn", "wake", "main", "reply"];
  // A turn of the box's coordinator is a wake of one long conversation, which is not counted apart.
  const turns = sum(["turn"], "conversations");
  const line = (name, played, real) => `  ${name}: ${Math.round(played / hours)} an hour (the real bots ${Math.round(real / REAL.hours)}, so ${(played / hours / (real / REAL.hours)).toFixed(2)} times)`;
  const { made } = REAL;
  return ["Beside the real bots, Dec 27, 2026, 11 AM to 3 PM ET:",
    ...(turns ? [line("Main chat turns", turns, made.turns)] : []), line("Main chat requests", sum(chats, "requests"), made.turnRequests),
    line("Helpers", sum(["helper"], "conversations"), made.helpers), line("Helpers' requests", sum(["helper"], "requests"), made.helperRequests)];
}
