/**
 * The waiting line for new turns on one ChatGPT account (docs/decisions/app-and-console/computer-logins.md, "One line per
 * ChatGPT account"). ChatGPT lets only a few new turns a minute start on an account (`turn_rate_limit_exceeded`) and
 * never refuses a request inside a turn that has started. Every bot on an environment shares its account, so without a
 * line they all come back in the same second, a few get in by luck, and the rest use up their tries and fail.
 *
 * A request that starts a turn waits here; the rest pass at once, untouched. Bots take turns, so one with ten helpers
 * holds nobody back. A bot's own turn, which has minutes where a helper has hours, goes before every bot's helpers, but
 * never more than two before one of the rest. A cloud box doesn't say which of the two it asks for, so all of its requests
 * are among the rest: look at this again when more bots run on computers. A refused one keeps its place, and nothing is sent
 * until the time ChatGPT named. Nothing gets round the limit: fewer requests are sent than before, not more. After
 * `HOLD_MS` a request is handed ChatGPT's own refusal, and its conversation keeps its place for a while, since Codex asks
 * again by itself. One whose caller has gone leaves the line and never reaches ChatGPT.
 *
 * In memory only: the account's transport object is the one place all of its requests pass, and a line that is lost with
 * it is a line that forms again.
 */

/**
 * The longest a request is held: two of ChatGPT's waits and some room. Codex waits four minutes for a first byte (tried
 * 2026-12-26), and a bot's own turn on a computer has eight in all.
 */
export const HOLD_MS = 170_000;
/** How long a conversation that was handed a refusal keeps its place. */
const PLACE_MS = 150_000;
/** Between two starts while ChatGPT is refusing: its first refusal is heard before many more are sent. */
const APART_MS = 250;
/** A wait shorter than this isn't worth a line in the log. */
const LOGGED_MS = 1_000;
/** How long after a refusal starts are still spaced. */
const WARY_MS = 180_000;
/** What may be kept to be sent again, one request and all of them. Past either, a request goes straight on, as before. */
const MAX_BODY = 8 * 1024 * 1024;
const MAX_HELD = 48 * 1024 * 1024;
const MAX_BOTS = 500;
/** How many bots' own turns go before one of the rest does, while any of those waits. */
const OWN_FIRST = 2;
/** How long a bot's last turn counts against it. After that only who came first does. */
const SERVED_MS = 180_000;
/** On a refusal handed back after waiting here, so the gateway doesn't wait a second time (`codexSignIn.js`). */
const WAITED = "x-context-line";

/** Whether a request starts a turn: ChatGPT gives a turn a mark with its first answer, and Codex sends it from then on. */
export const startsTurn = (request) =>
  request.method === "POST" && new URL(request.url).pathname === "/backend-api/codex/responses" && !request.headers.has("x-codex-turn-state");

/** How long ChatGPT asks to wait when it refuses a new turn, or null for any other answer, a used-up plan's included. */
export function turnWait(text, retryAfter) {
  try {
    if (JSON.parse(text)?.error?.code !== "turn_rate_limit_exceeded") return null;
  } catch {
    return null;
  }
  const seconds = Number(retryAfter ?? NaN);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 60) * 1000 : 60_000;
}

/** ChatGPT's refusal of a new turn, for one that was never sent: it would have got the same. */
const refusal = (ms) => Response.json({ error: { type: "rate_limit_error", code: "turn_rate_limit_exceeded", message: "Codex is at capacity, please try again later" } }, { status: 429, headers: { "retry-after": String(Math.max(1, Math.ceil(ms / 1000))), [WAITED]: "waited" } });

export function turnLine({ now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, log = (fields) => console.log(JSON.stringify(fields)) } = {}) {
  /** Those waiting: `{ bot, own, place, go }`. */
  const waiting = [];
  /** A conversation → its place and until when it is kept. */
  const places = new Map();
  /** A bot → its last turn sent: `count`, the order of sending, and `at`, when. A refused one is taken back. */
  const served = new Map();
  /** How many own turns were sent since one of the rest was. */
  let ownSent = 0;
  let nextPlace = 1;
  let nextServed = 1;
  let openAt = 0;
  let refusedAt = -Infinity;
  let sentAt = -Infinity;
  /** Each request held: its size, and until when at most. One whose caller is cut off may never say that it is done. */
  const held = new Set();
  let armed = false;

  /** Whether `one` goes before `other`: the bot that has waited longest since its last turn, and its oldest. */
  const countOf = (bot) => served.get(bot)?.count ?? 0;
  const before = (one, other) =>
    (countOf(one.bot) - countOf(other.bot) || one.place - other.place) < 0;

  /** Who may go next: the bots' own turns, or the rest once enough of those went, and whoever there is when one is missing. */
  function mayGo() {
    const own = waiting.filter((each) => each.own);
    const rest = waiting.filter((each) => !each.own);
    return own.length > 0 && (ownSent < OWN_FIRST || rest.length === 0) ? own : rest;
  }

  /** Lets the next one go when it may, and looks again for the one after. */
  function pump() {
    while (!armed && waiting.length > 0) {
      const wait = Math.max(openAt, now() - refusedAt < WARY_MS ? sentAt + APART_MS : 0) - now();
      if (wait > 0) {
        armed = true;
        setTimer(() => {
          armed = false;
          pump();
        }, wait);
        return;
      }
      for (const [bot, last] of served) if (last.at + SERVED_MS <= now()) served.delete(bot);
      const next = mayGo().reduce((best, each) => (before(each, best) ? each : best));
      waiting.splice(waiting.indexOf(next), 1);
      const earlier = served.get(next.bot);
      const mine = { count: nextServed++, at: now() };
      served.delete(next.bot);
      served.set(next.bot, mine);
      const ownBefore = ownSent;
      ownSent = next.own ? ownSent + 1 : 0;
      if (served.size > MAX_BOTS) served.delete(served.keys().next().value);
      sentAt = now();
      next.go(() => {
        ownSent = next.own ? Math.max(0, ownSent - 1) : Math.max(ownSent, ownBefore);
        if (served.get(next.bot) !== mine) return;
        if (earlier === undefined) served.delete(next.bot);
        else served.set(next.bot, earlier);
      });
    }
  }

  /** Once it may send: what takes that back if ChatGPT refuses it. False when `until` came first or the one who asked is gone. */
  const myTurn = (who, until, signal) => new Promise((resolve) => {
    const go = (may) => {
      clearTimer(timer);
      signal?.removeEventListener("abort", leave);
      resolve(may);
    };
    const one = { ...who, go };
    const leave = () => {
      const at = waiting.indexOf(one);
      if (at < 0) return;
      waiting.splice(at, 1);
      go(false);
    };
    const timer = setTimer(leave, Math.max(0, until - now()));
    waiting.push(one);
    signal?.addEventListener("abort", leave, { once: true });
    if (signal?.aborted) leave();
    pump();
  });

  function placeOf(thread) {
    for (const [key, kept] of places) if (kept.until <= now()) places.delete(key);
    const kept = thread === null ? undefined : places.get(thread);
    return kept?.place ?? nextPlace++;
  }

  const keep = (thread, place) => thread !== null && places.set(thread, { place, until: now() + PLACE_MS });

  /**
   * `forward(request)` sends one on, and its answer comes back as it is. `bot` is any word that is the same for all of
   * one bot's requests, `own` whether this is the bot's own turn and not a helper's.
   */
  return async function send(request, forward, { bot = "", own = false } = {}) {
    if (!startsTurn(request)) return await forward(request);
    for (const each of held) if (each.until <= now()) held.delete(each);
    const heldBytes = [...held].reduce((sum, each) => sum + each.bytes, 0);
    // The gateway's own say no length, so those are measured once read.
    if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY || heldBytes > MAX_HELD) return await forward(request);
    const thread = request.headers.get("thread-id");
    const came = now();
    const until = came + HOLD_MS;
    const place = placeOf(thread);
    const body = await request.arrayBuffer();
    const again = () => new Request(request.url, { method: "POST", headers: request.headers, body, signal: request.signal });
    if (body.byteLength > MAX_BODY) return await forward(again());
    const mine = { bytes: body.byteLength, until: until + PLACE_MS };
    held.add(mine);
    let tries = 0;
    const done = (outcome) => {
      if (tries > 1 || now() - came > LOGGED_MS) log({ worker: "bot-runner", event: "codex_line", outcome, tries, waitMs: now() - came, waiting: waiting.length });
    };
    try {
      for (;;) {
        // A line that breaks holds nobody: the request goes on as if there were none.
        const sent = await myTurn({ bot, own, place }, until, request.signal).catch(() => () => {});
        if (request.signal?.aborted) {
          done("gone");
          return new Response(null, { status: 499 });
        }
        // Held for as long as it may be, and never the first in line: what ChatGPT last said is still so.
        if (!sent) {
          keep(thread, place);
          done("refused");
          return refusal(openAt - now());
        }
        tries += 1;
        const response = await forward(again());
        if (response.status !== 429) {
          if (thread !== null) places.delete(thread);
          done("started");
          return response;
        }
        const text = await response.text();
        const wait = turnWait(text, response.headers.get("retry-after"));
        if (wait !== null) {
          sent();
          refusedAt = now();
          openAt = Math.max(openAt, now() + wait);
          if (openAt < until) continue;
          keep(thread, place);
        }
        done("refused");
        const headers = new Headers(response.headers);
        headers.delete("content-encoding");
        headers.delete("content-length");
        if (wait !== null) headers.set(WAITED, "waited");
        return new Response(text, { status: 429, headers });
      }
    } finally {
      held.delete(mine);
    }
  };
}
