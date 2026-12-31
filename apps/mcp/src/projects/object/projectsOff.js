// When Projects was last turned off here, and the last number given out by then: what tells a copy made since from the
// project it was copied from (`packages/projects/repeats.js`). Kept beside the counter, and after Projects is on again.

export function projectsOff(db, { now = Date.now } = {}) {
  const { marks, mark } = db;
  return {
    /** Some app was switched, and Projects is on or off now. Another app's switch while it is off changes nothing here. */
    switched(isOn) {
      const counters = db.counters();
      const wasOff = marks(["off_now"]).get("off_now") === 1;
      if (isOn === !wasOff) return;
      mark("off_now", isOn ? 0 : 1);
      if (isOn) return;
      mark("off_at", now());
      mark("off_last", counters.current("last"));
    },
    /** `{at, last}`, or null when it was never seen turned off. One read, and no write: a preview asks it too. */
    last() {
      const kept = marks(["off_at", "off_last"]);
      return kept.has("off_at") ? { at: kept.get("off_at"), last: kept.get("off_last") ?? 0 } : null;
    },
  };
}
