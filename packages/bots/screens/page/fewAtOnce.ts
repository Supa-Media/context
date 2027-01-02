/**
 * An ask that goes out a few at a time, the rest waiting their turn in order. For a list whose every row asks for
 * itself: 57 bots' statuses sent in the same second were refused together by a busy workspace, once a minute for as
 * long as the list was open (2026-12-26, SUPA-474).
 */
export function fewAtOnce<A extends readonly unknown[], R>(ask: (...args: A) => Promise<R>, most: number): (...args: A) => Promise<R> {
  let out = 0;
  const waiting: Array<() => void> = [];
  const next = () => {
    out -= 1;
    waiting.shift()?.();
  };
  return (...args) =>
    new Promise<R>((resolve, reject) => {
      const go = () => {
        out += 1;
        // Inside a promise, so an ask that throws gives its turn back like one that fails.
        void Promise.resolve().then(() => ask(...args)).then(resolve, reject).finally(next);
      };
      if (out < most) go();
      else waiting.push(go);
    });
}
