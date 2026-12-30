import { saveBindings } from "./bindings/save.js";
import { bundledApps } from "./catalog.js";
import { bindStages } from "./server.js";
import { boundedStore } from "./budget.js";

export function savePipeline(stages) {
  return {
    async checkNoteSave(store, save) {
      let { content } = save;
      const scoped = boundedStore(store);
      for (const check of stages.checkSave) {
        const result = await check(scoped, { ...save, content });
        if (result.refusal) return result;
        content = result.content;
      }
      return { content };
    },
    async prepareNoteSave(store, save) {
      let { content } = save;
      if (!save.stamp) return { content };
      const scoped = boundedStore(store);
      const callbacks = [];
      for (const prepare of stages.prepareSave) {
        const result = await prepare(scoped, { ...save, content });
        content = result.content;
        if (result.afterCommit) callbacks.push(result.afterCommit);
      }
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
    async afterSheetSave([store, ...authority], save, saved) {
      const scoped = boundedStore(store);
      for (const hook of stages.sheetSaved) await hook([scoped, ...authority], save, saved);
    },
  };
}

export const { checkNoteSave, prepareNoteSave, afterSheetSave } = savePipeline(
  bindStages(bundledApps, ["checkSave", "prepareSave", "sheetSaved"], saveBindings)
);
