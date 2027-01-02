/**
 * Bots turned off in Settings, Apps, as the gateway's own doors to a bot read it (`workspaceStore/botsSwitch.js` is the
 * object's side): every bot is paused, whatever its card says, and its page's calls answer that nothing runs here.
 * Settings that can't be read mean on, as for every app (`apps/switch.js`).
 */
import { appSwitches } from "../apps/switch.js";

const BOTS = { id: "bots" };

/** What a door's caller is told. */
export const BOTS_OFF = "Bots is turned off in this workspace. An owner can turn it on in Settings, Apps.";

export const botsOffHere = async (store) => (await appSwitches(store)(BOTS)().catch(() => true)) === false;

/** `card`, paused and marked `off` while Bots is off here. */
export async function unlessOff(store, card) {
  return card !== null && (await botsOffHere(store)) ? { ...card, off: true, props: { ...card.props, paused: "true" } } : card;
}
