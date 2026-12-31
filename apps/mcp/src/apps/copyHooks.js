// What a copy of a note is stored with. The gateway's Copy of one note (`live/fileCopy.js`) and the control plane's of a
// folder (`lib/fileOps/copying.ts`) both ask here, before the copy is written, so neither names an app.
import { copyBindings } from "./bindings/copy.js";
import { bundledApps } from "./catalog.js";
import { bindStages } from "./server.js";
import { boundedStore } from "./budget.js";
import { appSwitches } from "./switch.js";

/** Notes one ask takes at most, and their text: a folder's copy goes through in batches. */
export const COPY_BATCH = Object.freeze({ notes: 100, characters: 4 * 1024 * 1024 });

const stages = bindStages(bundledApps, ["noteCopied"], copyBindings);

/**
 * `copyTexts(store)` → `(notes) => texts`, for one copy: `notes` is `[{path, content}]`, each copy's own path and its
 * source's text. The app switches are read once however many batches it takes. An app that fails leaves a copy's text
 * as it was; whether the caller may copy was decided before.
 */
export function copyTexts(store) {
  const switchOf = appSwitches(store);
  return async function texts(notes) {
    let current = notes.map(({ content }) => content);
    for (const { manifest, run } of stages.noteCopied) {
      const given = notes.map(({ path }, at) => ({ path, content: current[at] }));
      const next = await Promise.resolve(run(boundedStore(store), { notes: given, isOn: switchOf(manifest) })).catch(() => null);
      current = current.map((content, at) => (typeof next?.[at] === "string" ? next[at] : content));
    }
    return current;
  };
}
