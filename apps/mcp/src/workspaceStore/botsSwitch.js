/**
 * Bots turned off in Settings, Apps (Seyi, 2027-01-02: "off should never remove the underlying files, but it should remove
 * the UI and stop the functionality of the app"; docs/decisions/app-and-console/bots-switch.md).
 *
 * Off, every bot here is paused, whatever its card says (`botDirectory.js`), nobody is called, and each run going now is
 * stopped. What arrives meanwhile is kept where it always is: the line in its note and the ask in the bot's queue. On
 * again, each bot with something waiting is called once, and the time off counts against nobody.
 *
 * Both are kept as one row for each bot and done on the alarm, so a runner that doesn't answer is asked again.
 */
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { backupCardOf, cardOnTex } from "../botRunner/onTex.js";
import { callRunner, runnerBound } from "../botRunner/runnerClient.js";
import { createControlPlane } from "../controlPlane.js";
import { appsOff, BOTS } from "./appsOff.js";
import { MACHINE_OPS, serveMachineCall } from "./serveMachines.js";
import { botCommentItems } from "./serveComments.js";

const { cardMailName, cardOwner } = botFolders;
const MINUTE = 60_000;
/** What a caller hears: as for a bot with nothing to call, so nothing is tried again and the ask waits in its queue. */
const NOT_TOLD = Object.freeze({ ok: false, status: 0, hook: false });
/** A run that was still starting when its bot was stopped is going by now, so each bot is stopped once more. */
const AGAIN_MS = 5 * MINUTE;
/** A stop or a call that failed is tried this often, each wait twice the last. */
const TRIES = 8;
/** How many are done at once. */
const AT_ONCE = 5;
const everything = () => true;

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_bots_switched (bot TEXT PRIMARY KEY, act TEXT NOT NULL, due INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, pass INTEGER NOT NULL DEFAULT 1)",
  "CREATE INDEX IF NOT EXISTS ws_bots_switched_due ON ws_bots_switched (due)",
  "CREATE TABLE IF NOT EXISTS ws_bots_off (id INTEGER PRIMARY KEY CHECK (id = 1), at INTEGER NOT NULL)",
];
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** @param {any} store the workspace object's store; `later(promise)` keeps the object awake for it, `arm()` sets its alarm */
export function botsSwitch(store, { env, later = () => {}, arm = () => {}, call = callRunner, bound = runnerBound, controlPlane = createControlPlane, cancel = (runId) => serveMachineCall(store, MACHINE_OPS.CANCEL, { runId, reason: "stopped" }), now = Date.now }) {
  const { sql } = store;
  for (const statement of SCHEMA) sql.exec(statement);
  const switches = appsOff(sql);
  const isOn = () => switches.isOn(BOTS);
  const cards = () => store.areaRoutines?.bots?.cards() ?? [];

  /** Ends what one bot has going: its run, and its turns and helpers on any computer and in any box. Throws where a box may still run. */
  async function stop(card) {
    const bot = cardMailName(card);
    const workspaceId = store.rows.workspaceId();
    const onTex = cardOnTex(card);
    await store.botComputers?.stop(bot);
    const going = (store.machines?.list() ?? []).flatMap((machine) => store.machines.liveRuns(machine.id)).filter((run) => run.bot === bot && run.kind !== "bot");
    for (const run of going) await cancel(run.runId);
    const boxed = botRunner.runsOnCloudflare(card.props) || backupCardOf(card) !== null;
    if (!boxed && !onTex && !botRunner.runsOnComputer(card.props)) return;
    const ask = async (path, more = {}) => {
      if (bound(env) && (await call(env, path, { workspaceId, bot, ...more }))?.ok !== true) throw new Error("box_not_stopped");
    };
    const ended = await Promise.allSettled([
      // Its grants end whatever its box answers, so nothing of it reads or writes here.
      cardOwner(card) === "" ? null : controlPlane(env).botRunEnd(workspaceId, { owner: cardOwner(card), bot }),
      boxed ? ask("/stop") : null,
      onTex ? ask("/tex/cancel", { all: true }) : null,
    ]);
    const failed = ended.find(({ status }) => status === "rejected");
    if (failed) throw failed.reason;
  }

  /** One bot's row, done; null forgets it, and a number is when it is due again. */
  async function turn(row, card, at) {
    if (row.act === "stop") {
      await stop(card);
      return row.pass === 1 ? at + AGAIN_MS : null;
    }
    const answer = await store.botWake.call(row.bot, at);
    // One with no webhook has nothing to call: its own check-in shows what waits.
    if (answer?.ok !== true && answer?.hook !== false) throw new Error("not_told");
    return null;
  }

  async function done(row, at) {
    const mine = "WHERE bot = ? AND act = ?";
    const card = cards().find((each) => cardMailName(each) === row.bot);
    let next = null;
    let failed = false;
    try {
      if (card !== undefined) next = await turn(row, card, at);
    } catch (error) {
      failed = true;
      if (row.tries + 1 < TRIES) next = at + MINUTE * 2 ** row.tries;
      console.log(JSON.stringify({ event: "bots_switch_failed", act: row.act, bot: row.bot, tries: row.tries + 1, gaveUp: next === null, reason: String(error?.message ?? "error").slice(0, 40) }));
    }
    if (next === null) sql.exec(`DELETE FROM ws_bots_switched ${mine}`, row.bot, row.act);
    else sql.exec(`UPDATE ws_bots_switched SET due = ?, tries = ?, pass = ? ${mine}`, next, failed ? row.tries + 1 : 0, failed ? row.pass : row.pass + 1, row.bot, row.act);
  }

  const waiting = (bot) => store.areaRoutines.inbox.counts(everything, bot).some((each) => each.count > 0) || botCommentItems(store, bot, everything).length > 0;

  function turnedOff(at) {
    sql.exec("INSERT INTO ws_bots_off (id, at) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET at = excluded.at", at);
    for (const card of cards()) keep(cardMailName(card), "stop", at);
  }

  function turnedOn(at) {
    const offAt = Number(all(sql.exec("SELECT at FROM ws_bots_off WHERE id = 1"))[0]?.at ?? at);
    sql.exec("DELETE FROM ws_bots_off WHERE id = 1");
    store.areaRoutines?.inbox?.states?.resume(offAt, at);
    store.obligationsDue?.botsOn(at);
    store.personWake?.resume(at);
    store.texBatch?.resume();
    store.botComputers?.resume();
    store.workWake?.resume(at);
    later(Promise.resolve(store.formRows?.tellHeld()).catch(() => null));
    for (const card of cards()) {
      const bot = cardMailName(card);
      // A bot Context runs from one list is looked at by `workWake.js`, a minute or so apart.
      if (bot === "" || card.props.paused === "true" || store.workWake?.holds(bot) || !waiting(bot)) continue;
      store.areaRoutines.inbox.states.calledOnce(bot);
      keep(bot, "wake", at);
    }
  }

  function keep(bot, act, at) {
    if (bot !== "") sql.exec("INSERT INTO ws_bots_switched (bot, act, due) VALUES (?, ?, ?) ON CONFLICT(bot) DO UPDATE SET act = excluded.act, due = excluded.due, tries = 0, pass = 1", bot, act, at);
  }

  return {
    isOn,
    /** `tell`, while Bots is on. Off, nothing leaves, whoever asks. */
    telling: (tell) => (message) => (isOn() ? tell(message) : Promise.resolve(NOT_TOLD)),
    /** The switch moved (`appsOff.js`). */
    switched(at = now()) {
      store.areaRoutines?.bots?.forget();
      // full-scan-ok: what was left of the last time it was switched, one row for each bot at most.
      sql.exec("DELETE FROM ws_bots_switched");
      if (isOn()) turnedOn(at);
      else turnedOff(at);
      arm();
    },
    /** When the next bot is due to be stopped or called, or null. */
    wake() {
      const due = all(sql.exec("SELECT MIN(due) AS due FROM ws_bots_switched"))[0]?.due;
      return due === null || due === undefined ? null : Number(due);
    },
    async run(at = now()) {
      const rows = all(sql.exec("SELECT bot, act, tries, pass FROM ws_bots_switched WHERE due <= ? ORDER BY due LIMIT ?", at, AT_ONCE));
      await Promise.all(rows.map((row) => done({ ...row, tries: Number(row.tries), pass: Number(row.pass) }, at)));
    },
  };
}
