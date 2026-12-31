/**
 * For an app's tests: a host for every way the things it may show from others can be missing, one at a time, all at
 * once, and none. Draw each of the app's pages with each (`docs/decisions/app-and-console/app-screens.md`).
 */
import { createElement } from "react";
import type { AppManifest } from "./app.js";
import type { NoteRow } from "./operations";
import type { TogetherFault, TogetherHost } from "./together";

export type TogetherCase = Readonly<{ name: string; host: TogetherHost; faults: TogetherFault[] }>;

/** `rows` are the notes in each folder the app uses. A question gets them as they are, so give the ones it should find. */
export function togetherCases(app: Pick<AppManifest, "uses">, rows: Readonly<Record<string, readonly NoteRow[]>>): TogetherCase[] {
  const used = (app.uses ?? []).map((use) => ("id" in use ? use.id : use.folder));
  const without = (name: string, missing: readonly string[]): TogetherCase => {
    const has = (item: string) => used.includes(item) && !missing.includes(item);
    const faults: TogetherFault[] = [];
    return {
      name, faults,
      host: {
        data: {
          ask: async (inputs) => inputs.map(({ folder, limit = 25 }) => {
            const found = rows[folder] ?? [];
            return { page: { kind: "noteQuery", rows: found.slice(0, limit), nextCursor: found.length > limit ? "more" : null } };
          }),
          subscribe: () => () => {},
        },
        folder: (job) => (has(job) ? job : null),
        appOn: () => true,
        canWrite: true,
        buttons: Object.fromEntries(used.filter((item) => item.includes(".") && has(item)).map((id) => [id, () => createElement("button", { "data-offer": id }, id)])),
        onFault: (fault) => void faults.push(fault),
      },
    };
  };
  return [without("with nothing it uses", used), ...used.map((item) => without(`without ${item}`, [item])), without("with all it uses", [])];
}
