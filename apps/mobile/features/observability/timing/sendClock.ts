import { noteTiming, now, type TimingEnd } from "./queue";

/** A message on its way, as Agent Mail's outbox holds it. */
interface Going {
  id: string;
  problem: string | null;
  landed?: unknown;
}

/**
 * Times a message in Agent Mail from the press on Send, everywhere the app runs: `mail-shown` until it is in its thread,
 * and `mail-saved` until the server has it (or `failed`, once the server refuses it). Only fixed names and
 * milliseconds are kept (`queue.ts`).
 *
 * The outbox gives a message its id after it has already been drawn, so either half may come first.
 */
export function sendClock() {
  const pressed = new Map<string, { at: number; online: boolean }>();
  const shown = new Map<string, number>();
  const ended = new Map<string, { at: number; end: TimingEnd }>();
  const say = (id: string) => {
    const press = pressed.get(id);
    if (press === undefined) return;
    const seen = shown.get(id);
    if (seen !== undefined && seen !== Infinity) {
      noteTiming({ kind: "wait", name: "mail-shown", end: "ok" }, press.at, seen);
      shown.set(id, Infinity);
    }
    const over = ended.get(id);
    if (over !== undefined && press.online) noteTiming({ kind: "wait", name: "mail-saved", end: over.end }, press.at, over.at);
    if (over !== undefined || (!press.online && seen !== undefined)) pressed.delete(id);
  };
  return {
    /** The outbox kept what was sent at `at`. One written offline has no server to wait for. */
    kept(id: string, at: number, online: boolean): void {
      pressed.set(id, { at, online });
      say(id);
    },
    /** What the page has just drawn as on its way. */
    drew(going: readonly Going[]): void {
      const at = now();
      for (const { id, problem, landed } of going) {
        if (!shown.has(id)) shown.set(id, at);
        if (!ended.has(id) && (problem !== null || landed !== undefined)) ended.set(id, { at, end: problem === null ? "ok" : "failed" });
        say(id);
      }
      const still = new Set(going.map((each) => each.id));
      for (const held of [shown, ended]) for (const id of held.keys()) if (!still.has(id)) held.delete(id);
    },
  };
}
