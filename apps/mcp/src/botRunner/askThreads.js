/**
 * Which mail threads people wait in for a bot on a computer, kept on its row in `machineRun.js` so Agent Mail can say
 * "Working" under the message a run is for, and "Stopped" where the run failed (docs/decisions/app-and-console/bot-signs.md).
 *
 * A list of `{note, thread, on}` as JSON: `on` is 1 for one the run going now was started for, 0 for one that came
 * since. Ids and paths only, never a word of the mail. As for a bot in the cloud (`infra/bot-runner/src/workSignal.js`),
 * only a person's message counts: another bot's ask shows nothing.
 */

/** The most kept for one bot, as many as a sign carries; the oldest goes first. */
export const MAX_ASKS = 20;
const THREAD = /^t_[a-z0-9]{1,16}$/;

const read = (json) => {
  try {
    const list = JSON.parse(json ?? "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};
const same = (a, b) => a.note === b.note && a.thread === b.thread;
const place = ({ note, thread }) => ({ note, thread });

/** The thread a message a person sent is in, or null for anyone else's, or one with no thread. */
export function askOf(message) {
  const person = message?.human === true || (typeof message?.from === "string" && message.from.startsWith("@"));
  const { note, thread } = message ?? {};
  return person && typeof note === "string" && note !== "" && note.length <= 512 && typeof thread === "string" && THREAD.test(thread) ? { note, thread } : null;
}

/** With one more waiting; null adds none. */
export function withAsk(json, ask) {
  const list = read(json);
  if (ask && !list.some((each) => each.on === 0 && same(each, ask))) list.push({ ...place(ask), on: 0 });
  return JSON.stringify(list.slice(-MAX_ASKS));
}

/** A run takes everything that waits. */
export function asksTaken(json) {
  const list = [];
  for (const each of read(json)) if (!list.some((one) => same(one, each))) list.push({ ...place(each), on: 1 });
  return JSON.stringify(list);
}

/** What the run going now is for. */
export const asksOn = (json) => read(json).filter((each) => each.on === 1).map(place);

/** All the people's threads still in the queue, including a run being retried. */
export function asksWaiting(json) {
  return read(json).map(place).filter((each, index, list) => list.findIndex((one) => same(one, each)) === index);
}

/** What came since it started, for the run after it. */
export const asksLeft = (json) => JSON.stringify(read(json).filter((each) => each.on === 0));

/** What a failed run left: its own, but not one the next run takes up at once. */
export function stoppedAsks(json) {
  const next = read(json).filter((each) => each.on === 0);
  return asksOn(json).filter((each) => !next.some((one) => same(one, each)));
}
