/**
 * Bots turned off in Settings, Apps (Seyi, 2027-01-02: "off should never remove the underlying files, but it should remove
 * the UI and stop the functionality of the app"; docs/decisions/app-and-console/bots-switch.md).
 *
 * Off, every bot here is paused, whatever its card says (`botDirectory.js`), nobody is called, and each run going now is
 * stopped. What arrives meanwhile is kept where it always is: the line in its note and the ask in the bot's queue. On
 * again, the bots with something open are looked at within a minute or two, and nothing counts as late for the time off.
 */
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { cardOnTex } from "../botRunner/onTex.js";
import { callRunner } from "../botRunner/runnerClient.js";
import { createControlPlane } from "../controlPlane.js";
import { appsOff, BOTS } from "./appsOff.js";

const { cardMailName, cardOwner } = botFolders;
/** What a caller hears: as for a bot with nothing to call, so the ask waits in its queue. */
const NOT_TOLD = Object.freeze({ ok: false, status: 0 });

/** @param {any} store the workspace object's store; `later(promise)` keeps the object awake for it */
export function botsSwitch(store, { env, later = () => {}, call = callRunner, controlPlane = createControlPlane }) {
  const switches = appsOff(store.sql);
  const isOn = () => switches.isOn(BOTS);

  /** Ends what one bot has going. Each way is asked only where its card runs, and a bot with nothing going hears nothing. */
  async function stop(card) {
    const bot = cardMailName(card);
    const workspaceId = store.rows.workspaceId();
    if (!bot || workspaceId === null) return;
    const owner = cardOwner(card);
    if (botRunner.runsOnComputer(card.props)) await store.botComputers?.stop(bot);
    if (botRunner.runsOnCloudflare(card.props)) await call(env, "/stop", { workspaceId, bot });
    // Tex takes no word to stop a turn. Without its grants it can read, write and send nothing more here.
    if (cardOnTex(card) && owner !== "") await controlPlane(env).botRunEnd(workspaceId, { owner, bot });
  }

  return {
    isOn,
    /** `tell`, while Bots is on. Off, nothing leaves, whoever asks. */
    telling: (tell) => (message) => (isOn() ? tell(message) : Promise.resolve(NOT_TOLD)),
    /** The switch moved (`appsOff.js`). */
    switched() {
      const bots = store.areaRoutines?.bots;
      bots?.forget();
      if (isOn()) {
        store.areaRoutines?.inbox?.states?.resume();
        store.workWake?.resume();
        store.texBatch?.resume();
        store.botComputers?.resume();
        for (const kind of ["botwake", "personwake"]) store.due?.touch(kind);
        return;
      }
      for (const card of bots?.cards() ?? []) {
        later(stop(card).catch((error) => console.log(JSON.stringify({ event: "bots_off_stop_failed", bot: cardMailName(card), reason: String(error?.name ?? "Error") }))));
      }
    },
  };
}
