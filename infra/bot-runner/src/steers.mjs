// A reply slot's steers inside the box (`humanReply.mjs` writes them, `work.mjs` shows them): a person wrote mid-run,
// the reserved reply slot already answered them, and the directive they gave is for the live orchestrator.
// Copied into the box beside `work.mjs` (`Dockerfile`), so it imports nothing but Node.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const MAX_SHOWN = 5;

/**
 * What a surfaced steer says (`takeSteers`). The same words as `humanReplyPlan.mjs` `STEER_NOTICE` (a test holds them
 * equal); that file is bundled in the Worker, this one only in the box.
 */
export const STEER_NOTICE = "Already answered by the reply slot: act on this directive, do NOT reply to the person again.";

/**
 * A reply slot's steer (`humanReply.mjs`): the person was already answered, and the directive is for this run. Kept in
 * `steers/` until an answer shows it (`takeSteers`); one read at a run's start came from the last run's leftovers and is
 * marked `carried`, so it is carried forward at most once (`scripts.js` `leftoverCommand`).
 */
export function keepSteer(dir, name, signal, carried) {
  const steers = join(dir, "steers");
  mkdirSync(steers, { recursive: true });
  try {
    if (carried) {
      writeFileSync(join(steers, name + ".tmp"), JSON.stringify({ ...signal, carried: true }));
      renameSync(join(steers, name + ".tmp"), join(steers, name));
      rmSync(join(dir, "inbox", name), { force: true });
    } else {
      renameSync(join(dir, "inbox", name), join(steers, name));
    }
  } catch { /* taken by an answer meanwhile */ }
}

/**
 * The steers waiting to be shown, from `steers/` and straight from the inbox, each moved to `steers-seen/` so it is
 * shown once (at most five an answer): a notice to act on each directive and not to reply to the person again. Null
 * when there are none.
 */
export function takeSteers(dir) {
  const seen = join(dir, "steers-seen");
  const shown = [];
  for (const from of [join(dir, "steers"), join(dir, "inbox")]) {
    if (!existsSync(from)) continue;
    for (const name of readdirSync(from).filter((n) => n.endsWith(".json")).sort()) {
      // At most five an answer; the rest wait for the next one.
      if (shown.length >= MAX_SHOWN) break;
      let signal;
      try { signal = read(join(from, name)); } catch { continue; }
      if (signal?.type !== "steer" || typeof signal.directive !== "string") continue;
      try {
        mkdirSync(seen, { recursive: true });
        renameSync(join(from, name), join(seen, name));
      } catch { continue; }
      shown.push({
        directive: signal.directive.slice(0, 300),
        ...(typeof signal.from === "string" ? { from: signal.from } : {}),
        ...(typeof signal.thread === "string" ? { thread: signal.thread } : {}),
        ...(typeof signal.at === "string" ? { at: signal.at } : {}),
        ...(signal.carried === true ? { fromLastRun: true } : {}),
      });
    }
  }
  return shown.length ? { steer: shown, steerNote: STEER_NOTICE } : null;
}
