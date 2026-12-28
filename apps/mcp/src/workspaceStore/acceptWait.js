/**
 * Work sent to a computer that never says it took it (docs/decisions/app-and-console/computers.md, "A computer that
 * does not answer").
 *
 * A laptop that goes to sleep keeps its socket: a frame sent there is written, nothing fails, and the computer reads as
 * connected until its network gives the connection up, which can take many minutes. A runner that is there says `accept`
 * or `refuse` within a second or two. So a run nobody answered for in `ACCEPT_WAIT_MS` is taken back: it ends the way
 * one the computer refused does, because it never started, and whoever asked goes on to the next place.
 *
 * Taking it back comes first and holds: the run is over here before anybody hears of it, so a computer that wakes later
 * and says `accept` is told to stop, and one that reconnects with it is not told to keep it (`machineSockets.js`).
 */

/** How long a computer has to answer for a run it was sent. */
export const ACCEPT_WAIT_MS = 60 * 1000;
/** A run stopped after this long with no answer is taken back at once: a computer that is there would have said. */
export const SOON_MS = 20 * 1000;

// Only the runs nobody has answered for yet are in it, so a look reads those and nothing else.
const SCHEMA = [`CREATE INDEX IF NOT EXISTS ws_machine_runs_unanswered ON ws_machine_runs (at) WHERE state = 'assigned'`];

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** `sql` is the object's, after `machines.js` made its tables. */
export function acceptWait(sql, now) {
  for (const statement of SCHEMA) sql.exec(statement);
  const unanswered = () => all(sql.exec("SELECT row FROM ws_machine_runs WHERE state = 'assigned'")).map((held) => JSON.parse(held.row));
  return {
    /** When the next one is given up on, or null when every run sent was answered for. */
    wake() {
      const starts = unanswered().map((run) => run.startedAt);
      return starts.length === 0 ? null : Math.min(...starts) + ACCEPT_WAIT_MS;
    },
    /** The runs whose time to answer is up. */
    over: () => unanswered().filter((run) => run.startedAt + ACCEPT_WAIT_MS <= now()),
    /** Whether a run being stopped has waited long enough to be taken back now. */
    silent: (run) => run?.state === "assigned" && run.startedAt + SOON_MS <= now(),
  };
}

/**
 * How such a run ends. One its person had stopped was stopped. Any other reads as a computer that is offline, in the
 * shape of a runner's own refusal: every reader already takes that as work that never began. `untaken` says so of both,
 * so Tex may do the work elsewhere without asking a computer that is not there.
 */
export const unansweredEnd = (run) =>
  Number.isSafeInteger(run.stoppedAt)
    ? { event: { kind: "result", outcome: "cancelled", session: run.session ?? null }, result: { outcome: "cancelled", error: "stopped before it was taken", untaken: true, wallMs: 0 } }
    : { event: { kind: "refused", code: "offline", until: null }, result: { outcome: "failed", error: "refused: offline", refused: "offline", untaken: true, wallMs: 0 } };
