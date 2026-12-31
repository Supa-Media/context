/**
 * One change at a time in a group chat (Dev2, 2026-11-13, one turn per text):
 * a chat's turns run side by side, and a tool that changes something (a note
 * written, a mail sent, a calendar change, a job started) takes this chat's
 * write lock for the length of that one call. Reads never take it.
 *
 * Held in the chat's own Tex store object, in memory only: the object is the
 * one place every turn of the chat reaches, and a lock lost when the object
 * is evicted only drops an ordering aid, never a write. A lock is leased
 * (`LOCK_LEASE_MS`), so a turn that died holding it holds nothing for long.
 *
 * `before` names the other turn's change that the lock waited for (its tool
 * and when), so the next turn is told to reread before it changes the same
 * thing (`agent/chatWriteLock.js`).
 *
 * `pages` are what the call changes and `job` the background job making it
 * (`agent/pageWorkers.js`): a job's page is its own for `CLAIM_MS` after its
 * last change there, and a call from anyone else gets `claimed`, the job's
 * title, in place of the lock. A caller that knows the job has ended says so
 * (`ended`), and the claim goes.
 */

/** How long one held lock lasts at most: a tool call longer than this is not waited for. */
export const LOCK_LEASE_MS = 60_000;
/** Another turn's change this recent is named to the turn that takes the lock next. */
export const RECENT_CHANGE_MS = 120_000;
/** How long after a job's last change to a page nobody else in the chat may change it. */
export const CLAIM_MS = 120_000;

export function writeLocks(now = Date.now) {
  let held = null;
  let last = null;
  const claims = new Map(); // page -> { job, title, until }
  const gone = new Map(); // a job said to have ended -> until when a last step of its own claims nothing
  const release = (ended, at) => {
    for (const [job, until] of gone) if (until <= at) gone.delete(job);
    for (const job of Array.isArray(ended) ? ended : []) gone.set(job, at + CLAIM_MS);
    for (const [page, claim] of claims) if (claim.until <= at || gone.has(claim.job)) claims.delete(page);
  };
  return {
    /** Take the lock for `turn` (its `tool`): `{ ok: false }` while another turn holds it, with `claimed` while another job is on its page. */
    take({ turn, tool, pages = [], job = null, ended = [] }) {
      const at = now();
      if (typeof turn !== "string" || turn === "") return { ok: false };
      const wanted = Array.isArray(pages) ? pages : [];
      release(ended, at);
      const other = wanted.map((page) => claims.get(page)).find((claim) => claim !== undefined && claim.job !== job?.id);
      if (other !== undefined) return { ok: false, claimed: other.title };
      if (held !== null && held.until > at && held.turn !== turn) return { ok: false };
      held = { turn, tool: String(tool ?? ""), until: at + LOCK_LEASE_MS };
      if (job?.claims === true && typeof job.id === "string" && !gone.has(job.id)) for (const page of wanted) claims.set(page, { job: job.id, title: String(job.title ?? ""), until: at + CLAIM_MS });
      const before = last !== null && last.turn !== turn && at - last.at < RECENT_CHANGE_MS ? { tool: last.tool, at: last.at } : null;
      return { ok: true, ...(before ? { before } : {}) };
    },
    /** Give it back; only its holder can. Pages held by jobs that have `ended` are free from here. */
    give({ turn, ended = [] }) {
      release(ended, now());
      if (held !== null && held.turn === turn) {
        last = { turn, tool: held.tool, at: now() };
        held = null;
      }
      return { ok: true };
    },
  };
}
