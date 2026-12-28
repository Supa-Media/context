/**
 * How many tokens the played bots would use, estimated from real ones (asked for by Dev, 2026-12-27: "modify our existing
 * simulators to show estimated token use and get it to where it matches our current usage, then we can tweak the system").
 *
 * A model reads its whole conversation again on every request. So a conversation has a start (its instructions, tools and
 * brief), grows with each request, and is counted request by request: what it held is read from cache, what is new is
 * written to it. `MEASURED` is fitted to real runs (`README.md`, "Estimated tokens"), and `--tokens helper.own=10000`
 * changes a number of it, to see what a change to the system would save.
 *
 * This is a report of its own. The score still weighs turns with the made-up `TURN` in `bots.mjs`, so it can be compared
 * with older runs.
 */
const HOUR = 3_600_000;

/**
 * By engine and kind of conversation, in tokens. `shared` starts every one of them alike and is read from cache while
 * another used it within the hour; `own` is the rest of its start. Each of its first `READING_IN` requests adds `reads`, as
 * it finds its way about, and a later one `grows`. `writes` is a request's output. `resumed` is the share that go on with an
 * older conversation of `from` tokens. `requests` is how many one played step of a main chat stands for, or what a
 * helper's are multiplied by, and `more` how much longer a turn is for each thing it is given after the first. `trim` is
 * the size it is cut back at, and `skips` the share of conversations that need no model.
 */
export const MEASURED = Object.freeze({
  "claude-code": {
    helper: { shared: 15_900, own: 8_100, reads: 11_500, grows: 1_800, writes: 840, resumed: 0.28, from: 105_000, trim: 365_000, requests: 1, skips: 0 },
    // A main chat's turn that starts afresh, as on an orchestrator.
    turn: { shared: 18_400, own: 13_700, reads: 3_700, grows: 2_300, writes: 590, resumed: 0, from: 0, trim: 365_000, requests: 2.1, more: 0.07, skips: 0 },
    // The box's own coordinator goes on in one conversation; a main session and a quick reply are new each time.
    wake: { shared: 18_400, own: 13_700, reads: 4_000, grows: 4_000, writes: 550, resumed: 0, from: 0, trim: 120_000, requests: 1, more: 0.07, skips: 0 },
    main: { shared: 18_400, own: 13_700, reads: 4_000, grows: 4_000, writes: 550, resumed: 0, from: 0, trim: 365_000, requests: 1, skips: 0 },
    reply: { shared: 18_400, own: 13_700, reads: 3_700, grows: 2_300, writes: 590, resumed: 0, from: 0, trim: 365_000, requests: 1, skips: 0 },
  },
  codex: {
    helper: { shared: 9_800, own: 4_800, reads: 6_000, grows: 2_100, writes: 170, resumed: 0.53, from: 88_000, trim: 250_000, requests: 1, skips: 0 },
    turn: { shared: 10_200, own: 10_500, reads: 2_600, grows: 1_900, writes: 85, resumed: 0.15, from: 120_000, trim: 250_000, requests: 2.6, more: 0.07, skips: 0 },
    wake: { shared: 10_200, own: 10_500, reads: 2_600, grows: 1_900, writes: 85, resumed: 0, from: 0, trim: 120_000, requests: 1, more: 0.07, skips: 0 },
    main: { shared: 10_200, own: 10_500, reads: 2_600, grows: 1_900, writes: 85, resumed: 0, from: 0, trim: 250_000, requests: 1, skips: 0 },
    reply: { shared: 10_200, own: 10_500, reads: 2_600, grows: 1_900, writes: 85, resumed: 0, from: 0, trim: 250_000, requests: 1, skips: 0 },
  },
});
/** The requests after its first in which a conversation reads itself in. */
export const READING_IN = 5;
/** The share of an older conversation that is still in the cache when it is gone on with. */
const KEPT = 0.95;
/** Seconds one request of a working helper takes, its tool call included. */
export const REQUEST_SECONDS = 9.4;
/** How long the provider keeps a conversation in its cache after its last request. */
export const CACHE_MS = HOUR;
/** The summary a trimmed conversation goes on with, which the model writes after reading all of it. */
const TRIMMED_TO = 10_000;

export const FIELDS = Object.freeze({ fresh: "new input", cacheWrite: "cache writes", cacheRead: "cache reads", output: "output" });
/** An empty count. */
export const noUsage = () => ({ requests: 0, conversations: 0, fresh: 0, cacheWrite: 0, cacheRead: 0, output: 0 });
/** `into` with `more` added to it, field by field. */
export const addUsage = (into, more) => {
  for (const key of Object.keys(into)) into[key] += more[key] ?? 0;
  return into;
};
export const totalOf = (use) => Object.keys(FIELDS).reduce((sum, key) => sum + use[key], 0);

/** `MEASURED` with `--tokens` applied: `helper.own=10000` for every engine, `codex.turn.requests=2` for one. */
export function settingsWith(changes = {}) {
  const settings = structuredClone(MEASURED);
  for (const [path, text] of Object.entries(changes)) {
    const parts = path.split(".");
    const engines = settings[parts[0]] ? [parts.shift()] : Object.keys(settings);
    const [kind, name] = parts;
    const places = engines.map((engine) => settings[engine][kind]).filter((place) => place && Object.hasOwn(place, name));
    const value = Number(text);
    if (parts.length !== 2 || places.length === 0 || text === "" || !(value >= 0 && Number.isFinite(value)) || (["skips", "resumed"].includes(name) && value > 1)) throw new Error(`--tokens ${path}=${text} is no number the token model has or can take (tokens.mjs MEASURED)`);
    for (const place of places) place[name] = value;
  }
  for (const [engine, kinds] of Object.entries(settings)) for (const [kind, { shared, own, reads, grows, from, resumed, trim }] of Object.entries(kinds)) {
    // Below this every request would trim again.
    if (trim < shared + own + TRIMMED_TO + Math.max(reads, grows) * 2 || (resumed > 0 && trim < from)) throw new Error(`--tokens: ${engine}.${kind} is trimmed at ${trim}, below what it can start with`);
  }
  return settings;
}

/** What the estimate rests on, for the end of a report. */
export function tokenAssumptions(settings) {
  const changed = JSON.stringify(settings) !== JSON.stringify(MEASURED);
  const { helper } = settings["claude-code"];
  const thousand = (value) => `${(value / 1000).toFixed(1)}k`;
  return [
    `Estimated tokens: a new Claude Code helper starts at ${thousand(helper.shared + helper.own)} tokens and adds ${thousand(helper.reads)} with each of its first ${READING_IN} requests, then ${thousand(helper.grows)}; ${changed ? "--tokens changed some of these numbers, the rest are" : "these numbers are"} fitted to half an hour of real counts of Dec 27, 2026`,
    "Estimated tokens of coordinator wakes, main sessions and quick replies are rough: no real ones were counted",
  ];
}

/** Counts every conversation of a simulated day. */
export class Meter {
  #warm = new Map();
  #kept = new Map();
  /** Conversations opened of each kind. */
  #opened = new Map();
  /** Tokens by `engine kind model`. */
  used = new Map();

  constructor(settings = MEASURED) {
    this.settings = settings;
  }

  /** The conversation `key` names, gone on with if it is known, or a new one. */
  open({ engine, kind, model, key = null }) {
    const known = key === null ? undefined : this.#kept.get(key);
    if (known) return known;
    const shape = this.settings[engine][kind];
    const talk = { shape, engine, kind, model, asked: 0, held: 0, at: -Infinity, owed: 0 };
    // The shares are spread evenly over the conversations, in the order they start.
    const place = `${engine} ${kind}`;
    const opened = (this.#opened.get(place) ?? 0) + 1;
    this.#opened.set(place, opened);
    const falls = (share) => Math.floor(opened * share + 1e-9) > Math.floor((opened - 1) * share + 1e-9);
    talk.skipped = falls(shape.skips);
    talk.older = falls(shape.resumed);
    if (key !== null) this.#kept.set(key, talk);
    return talk;
  }

  /** `count` more requests in a conversation at `now`. A part of a request is carried over to the next time. */
  ask(talk, count, now) {
    const { shape } = talk;
    const use = noUsage();
    if (talk.skipped) return use;
    talk.owed += count;
    const whole = Math.floor(talk.owed + 1e-9);
    talk.owed -= whole;
    for (let i = 0; i < whole; i += 1) this.#request(talk, use, now);
    const name = `${talk.engine} ${talk.kind} ${talk.model}`;
    if (!this.used.has(name)) this.used.set(name, noUsage());
    addUsage(this.used.get(name), use);
    return use;
  }

  #request(talk, use, now) {
    const { shape, engine, model } = talk;
    const warmth = `${engine} ${model} ${shape.shared}`;
    // What it held is read from the cache, or written again once the cache has let it go.
    const old = now - talk.at < CACHE_MS ? "cacheRead" : "cacheWrite";
    const grows = talk.asked > READING_IN || talk.older ? shape.grows : shape.reads;
    if (talk.asked === 0) {
      use.conversations += 1;
      if (talk.older) {
        talk.held = shape.from;
        const kept = Math.round(shape.from * KEPT);
        use.cacheRead += kept;
        use.cacheWrite += shape.from - kept;
      } else {
        const warm = now - (this.#warm.get(warmth) ?? -Infinity) < CACHE_MS;
        use[warm ? "cacheRead" : "cacheWrite"] += shape.shared;
        use.cacheWrite += shape.own;
        talk.held = shape.shared + shape.own;
      }
    } else {
      if (talk.held + grows > shape.trim) {
        use[old] += talk.held;
        use.cacheRead += shape.shared;
        use.output += TRIMMED_TO;
        use.requests += 1;
        talk.held = shape.shared + shape.own + TRIMMED_TO;
        use.cacheWrite += talk.held - shape.shared;
      } else use[old] += talk.held;
      use.cacheWrite += grows;
      talk.held += grows;
    }
    talk.asked += 1;
    use.requests += 1;
    use.output += shape.writes;
    talk.at = now;
    this.#warm.set(warmth, now);
  }
}

/** Per million tokens off peak, as DeepSeek listed them on Dec 27, 2026: text not in its cache, text in it, output. The
 * runner's own list (`botRunner.cjs`) has the peak prices, twice these, and none for cached text. */
export const DEEPSEEK = Object.freeze({ "DeepSeek Flash": [0.15, 0.003, 0.6], "DeepSeek V4 Pro": [0.66, 0.022, 1.98] });
export const deepseekUsd = (name, use) => {
  const [missed, hit, output] = DEEPSEEK[name];
  return ((use.fresh + use.cacheWrite) * missed + use.cacheRead * hit + use.output * output) / 1e6;
};

const KINDS = { helper: "Helpers", turn: "Main chat turns", wake: "Coordinator wakes", main: "Main sessions", reply: "Quick replies" };
const million = (value) => `${(value / 1e6).toFixed(1)}M`;
const count = (value, one) => `${value.toLocaleString("en-US")} ${one}${value === 1 ? "" : "s"}`;
const inWords = (use) => `${million(totalOf(use))}: ${Object.entries(FIELDS).filter(([key]) => use[key] > 0).map(([key, name]) => `${million(use[key])} ${name}`).join(", ")}. ${count(use.requests, "request")} in ${count(use.conversations, "conversation")}`;

/** Many days' `Meter.used`, each a list of `[name, use]`, added up: in all, and by engine and kind. */
export function tokensOf(lists) {
  const all = noUsage(), parts = {};
  for (const [name, use] of lists.flat()) {
    const [engine, kind] = name.split(" ");
    addUsage(all, use);
    addUsage((parts[`${engine} ${kind}`] ??= noUsage()), use);
  }
  return { all, parts };
}

/** The report's lines. `days` is how many days of 24 hours were played, for what one of them costs. */
export function tokenWords({ all, parts }, days, before) {
  const was = before && totalOf(before.all) > 0 ? `  (was ${million(totalOf(before.all))}, ${Math.round((totalOf(all) / totalOf(before.all) - 1) * 100)}%)` : "";
  return [`Estimated tokens: ${inWords(all)}${was}`,
    ...Object.entries(parts).sort(([, a], [, b]) => totalOf(b) - totalOf(a)).map(([name, use]) => {
      const [engine, kind] = name.split(" ");
      return `  ${KINDS[kind]} on ${engine === "codex" ? "Codex" : "Claude Code"}: ${inWords(use)}`;
    }),
    `  A day of 24 hours like this at DeepSeek's off-peak prices: ${Object.keys(DEEPSEEK).map((name) => `$${(deepseekUsd(name, all) / days).toFixed(2)} on ${name}`).join(", ")}`];
}
