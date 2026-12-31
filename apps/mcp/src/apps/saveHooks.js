import { saveBindings } from "./bindings/save.js";
import { bundledApps } from "./catalog.js";
import { bindStages } from "./server.js";
import { boundedStore } from "./budget.js";
import { hostStages } from "./hostStages.js";
import { appSwitches } from "./switch.js";

// Each app works within its own limits. The host's stage follows with the writer's own store.
export function savePipeline(stages, host = {}) {
  return {
    async checkNoteSave(store, save) {
      let { content } = save;
      const scoped = boundedStore(store);
      for (const { run } of stages.checkSave) {
        const result = await run(scoped, { ...save, content });
        if (result.refusal) return result;
        content = result.content;
      }
      return host.checkSave ? host.checkSave(store, { ...save, content }) : { content };
    },
    async prepareNoteSave(store, save) {
      let { content } = save;
      if (!save.stamp) return { content };
      const scoped = boundedStore(store);
      const callbacks = [];
      const switchOf = save.switchOf ?? appSwitches(store);
      for (const { manifest, run } of stages.prepareSave) {
        const result = await run(scoped, { ...save, content, isOn: switchOf(manifest) });
        content = result.content;
        if (result.afterCommit) callbacks.push(result.afterCommit);
      }
      if (host.prepareSave) ({ content } = await host.prepareSave(store, { ...save, content }));
      if (!callbacks.length) return { content };
      // Only the host supplies the committed text, tier and seal. Two observers
      // of the same commit must share its delivery, including a failed one.
      let delivery;
      async function deliver(saved) {
        const lines = [];
        for (const callback of callbacks) lines.push(...await callback(saved));
        return lines;
      }
      return { content, afterCommit: saved => delivery ??= deliver(saved) };
    },
    /** Whether every app kept what it adds after the save: an app answers false when it could not. */
    async afterSheetSave([store, ...authority], save, saved) {
      const scoped = boundedStore(store);
      let kept = true;
      for (const { run } of stages.sheetSaved) if (await run([scoped, ...authority], save, saved) === false) kept = false;
      return kept;
    },
  };
}

export const { checkNoteSave, prepareNoteSave, afterSheetSave } = savePipeline(
  bindStages(bundledApps, ["checkSave", "prepareSave", "sheetSaved"], saveBindings),
  hostStages
);
