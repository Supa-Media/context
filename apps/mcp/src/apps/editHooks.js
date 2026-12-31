import { editBindings } from "./bindings/edit.js";
import { bundledApps } from "./catalog.js";
import { bindStages } from "./server.js";
import { boundedStore } from "./budget.js";
import { hostStages } from "./hostStages.js";
import { appSwitches } from "./switch.js";

const stages = bindStages(bundledApps, ["appSaved", "toolSaved"], editBindings);

export function afterAppSave(store, session, save) {
  const scoped = boundedStore(store);
  const switchOf = appSwitches(store);
  for (const { manifest, run } of stages.appSaved) run(scoped, session, { ...save, isOn: switchOf(manifest) });
  hostStages.appSaved(store, session, save);
}

export async function afterToolSave(store, session, call, callTool) {
  if (call.name !== "write_note" || !call.result || call.result.isError) return;
  const scoped = boundedStore(store);
  const switchOf = call.switchOf ?? appSwitches(store);
  for (const { manifest, run } of stages.toolSaved) await run(scoped, session, { ...call, isOn: switchOf(manifest) }, callTool);
}
