import { editBindings } from "./bindings/edit.js";
import { bundledApps } from "./catalog.js";
import { bindStages } from "./server.js";
import { boundedStore } from "./budget.js";

const stages = bindStages(bundledApps, ["appSaved", "toolSaved"], editBindings);

export function afterAppSave(store, session, save) {
  const scoped = boundedStore(store);
  for (const hook of stages.appSaved) hook(scoped, session, save);
}

export async function afterToolSave(store, session, call, callTool) {
  if (call.name !== "write_note" || !call.result || call.result.isError) return;
  const scoped = boundedStore(store);
  for (const hook of stages.toolSaved) await hook(scoped, session, call, callTool);
}
