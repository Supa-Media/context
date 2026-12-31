// Whether an app is on in this workspace, for a hook about to do something
// the app adds: hand out a number, start a lifecycle. Asked only then, so an
// ordinary save reads no settings, and read once however many hooks ask.
// Checks that protect a save never ask. Settings that can't be read mean on,
// as everywhere else a switch is read (`plugins/enablement.js`).
import { contextPluginById } from "../plugins/catalog.js";
import { pluginEnabled, readEnablement } from "../plugins/enablement.js";

export function appSwitches(store) {
  let settings;
  return ({ id }) => async () => {
    settings ??= readEnablement(store);
    return pluginEnabled(contextPluginById("context-app-" + id), (await settings).decisions);
  };
}
