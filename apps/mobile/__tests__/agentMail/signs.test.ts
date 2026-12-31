/**
 * What the page says under a message to a bot (`agentMail/data/signs.ts`, SUPA-290).
 *
 * ## Sabotage record
 *
 * Each was applied, run, seen to fail the named case, and reverted:
 *  1. `each.until > now` dropped from `threadSign` → "a run that dies says nothing once its time is up".
 *  2. The thread check dropped from it → "a bot at work on another thread says nothing here".
 *  3. `work.how !== "main"` dropped → "an answer ends Writing, and work that goes on is still said".
 *  4. The `newest` check dropped from `readWords` → "only the newest message to each bot says it was read".
 *  5. `Math.max` taken out of `since` → "the time counts from the message, or from when work on it began".
 *  6. The `ack` check dropped → "'On it' is not an answer".
 */

import { describe, expect, test } from "@jest/globals";
import type { BotWork } from "@context/shared/src/botSign.cjs";
import { LATE_ELSEWHERE_MS, LATE_HERE_MS, readWords, threadSign, workedFor, type BotNow } from "../../features/console/agentMail/data/signs";
import type { MessageRow } from "../../features/console/agentMail/data/types";
import { ME, PEOPLE } from "../../features/console/agentMail/fake/people";

const at = (minute: number) => new Date(2026, 5, 16, 14, minute).toISOString();
const ms = (minute: number) => Date.parse(at(minute));
const line = (from: string, to: string, minute: number, more: Partial<MessageRow> = {}): MessageRow => ({ message: `${from}-${minute}`, at: at(minute), from, to, kind: "note", text: "Words", reply_to: null, ...more });
const mine = line(ME, "marlow", 14);
const theirs = line("marlow", ME, 16);
const work = (more: Partial<BotWork> = {}): BotWork => ({ thread: "n:t_1", how: "main", since: ms(15), until: ms(27), ...more });
const sign = (talk: MessageRow[], bot: BotNow, now = ms(15), more: { closed?: boolean; id?: string } = {}) => {
  const answer = threadSign({ thread: "n:t_1", closed: more.closed === true, talk, me: ME, bots: [{ party: PEOPLE[more.id ?? "marlow"]!, now: bot }], now });
  return { words: answer.sign?.words ?? null, kind: answer.sign?.kind ?? null, marked: answer.sign?.marked ?? null, until: answer.until };
};

describe("read", () => {
  const say = (message: MessageRow, talk = [message], several = false) => readWords(message, talk, { me: ME, people: PEOPLE, now: ms(20), several });
  test("when it was read, when it is known not to be, and nothing where nothing is known", () => {
    expect(say({ ...mine, read_at: at(15) })).toBe("Read 2:15 PM");
    expect(say({ ...mine, read_at: null })).toBe("Sent 2:14 PM");
    expect(say(mine)).toBeNull();
    expect(say({ ...mine, read_at: at(15) }, undefined, true)).toBe("Read by Marlow 2:15 PM");
  });
  test("only the newest message to each bot says it was read, never a person's or somebody else's", () => {
    const first = { ...line(ME, "marlow", 1), read_at: at(2) };
    const quill = { ...line(ME, "quill", 3), read_at: at(4) };
    const last = { ...mine, read_at: null };
    expect([first, quill, last].map((each) => say(each, [first, quill, last], true))).toEqual([null, "Read by Quill 2:04 PM", "Sent 2:14 PM"]);
    expect(say({ ...line("quill", "marlow", 5), read_at: at(6) })).toBeNull();
    expect(readWords({ ...line(ME, "sam", 5), read_at: at(6) }, [], { me: ME, people: { sam: { id: "sam", name: "Sam", seat: "", kind: "person" } }, now: ms(20), several: false })).toBeNull();
  });
});

describe("at work", () => {
  test("Writing, Working, or the bot's own step", () => {
    expect(sign([mine], { work: [work({ how: "quick" })] }).words).toBe("Writing");
    expect(sign([mine], { work: [work({ how: "run" })] }).words).toBe("Working");
    expect(sign([mine], { work: [work({ step: "Checking the crane bookings" })] })).toEqual({ words: "Checking the crane bookings", kind: "working", marked: false, until: ms(27) });
  });
  test("an answer ends Writing, and work that goes on is still said", () => {
    expect(sign([mine, theirs], { work: [work({ how: "quick" })] }).words).toBeNull();
    expect(sign([mine, theirs], { work: [work({ how: "run" })] }).words).toBeNull();
    expect(sign([mine, theirs], { work: [work()] }).words).toBe("Working");
  });
  test("'On it' is not an answer", () => {
    expect(sign([mine, { ...theirs, kind: "ack" }], { work: [work({ how: "run" })] }).words).toBe("Working");
  });
  test("the time counts from the message, or from when work on it began, whichever is later", () => {
    const since = (talk: MessageRow[], more: Partial<BotWork>) => threadSign({ thread: "n:t_1", closed: false, talk, me: ME, bots: [{ party: PEOPLE.marlow!, now: { work: [work(more)] } }], now: ms(20) }).sign?.since;
    expect(since([mine], { since: ms(1) })).toBe(ms(14));
    expect(since([mine], { since: ms(15) })).toBe(ms(15));
    expect(since([mine, theirs], { since: ms(1) })).toBe(ms(14));
    expect([0, 42, 60, 185, 4320].map((seconds) => workedFor(0, seconds * 1000))).toEqual([null, "42s", "1m 0s", "3m 5s", "1h 12m"]);
    expect(workedFor(5_000, 0)).toBeNull();
  });
  test("a run that dies says nothing once its time is up", () => {
    expect(sign([mine], { work: [work()] }, ms(27) - 1).words).toBe("Working");
    expect(sign([mine], { work: [work()] }, ms(27)).words).toBeNull();
  });
  test("a bot at work on another thread says nothing here, nor in a closed one or an empty one", () => {
    expect(sign([mine], { work: [work({ thread: "n:t_2" })] }).words).toBeNull();
    expect(sign([mine], { work: [work()] }, ms(15), { closed: true }).words).toBeNull();
    expect(sign([], { work: [work()] }).words).toBeNull();
  });
  test("work is said before anything that is wrong", () => {
    expect(sign([mine], { here: true, word: "paused", work: [work()] }).words).toBe("Working");
  });
});

describe("not at work", () => {
  test("a computer waiting notice belongs only to the unanswered sender's thread", () => {
    const waiting = { work: [work({ how: "waiting" })] };
    expect(sign([mine], waiting)).toEqual({ words: "Waiting for a computer", kind: "waiting", marked: false, until: ms(27) });
    expect(sign([mine, theirs], waiting).words).toBeNull();
    expect(sign([mine], waiting, ms(27)).words).toBeNull();
    expect(sign([mine], { work: [work({ how: "waiting", thread: "n:t_2" })] }).words).toBeNull();
  });
  test("Stopped, until it is answered or asked again", () => {
    const stopped = { here: true, work: [work({ how: "stopped", since: ms(18), until: ms(59) })] };
    expect(sign([mine], stopped, ms(20))).toEqual({ words: "Stopped", kind: "stopped", marked: true, until: ms(59) });
    expect(sign([mine, theirs], stopped, ms(20)).words).toBeNull();
    expect(sign([mine, line(ME, "marlow", 19)], stopped, ms(20)).words).toBeNull();
  });
  test("Paused is marked where somebody has to end it, and plain where it ends by itself", () => {
    expect(sign([mine], { word: "paused" })).toMatchObject({ words: "Paused", marked: true });
    expect(sign([mine], { word: "paused", until: ms(50) })).toEqual({ words: "Paused", kind: "paused", marked: false, until: ms(50) });
    expect(sign([mine, theirs], { word: "paused" }).words).toBeNull();
  });
  test("Not picked up yet after five minutes here and three missed looks elsewhere, and says when to look again", () => {
    const unread = { ...mine, read_at: null };
    const sent = ms(14);
    expect(sign([unread], { here: true }, sent + LATE_HERE_MS - 1)).toMatchObject({ words: null, until: sent + LATE_HERE_MS });
    expect(sign([unread], { here: true }, sent + LATE_HERE_MS)).toMatchObject({ words: "Not picked up yet", marked: true });
    expect(sign([unread], { here: false }, sent + LATE_ELSEWHERE_MS - 1).words).toBeNull();
    expect(sign([unread], { here: false }, sent + LATE_ELSEWHERE_MS).words).toBe("Not picked up yet");
  });
  test("nothing where it was read, or where whether it was is not known", () => {
    for (const read of [{ read_at: at(15) }, {}]) expect(sign([{ ...mine, ...read }], { here: true }, ms(59)).words).toBeNull();
    expect(sign([{ ...mine, read_at: null }], {}, ms(59)).words).toBeNull();
  });
  test("only the bot a message was sent to is late with it", () => {
    expect(sign([{ ...line(ME, "quill", 14), read_at: null }], { here: true }, ms(59)).words).toBeNull();
  });
});
