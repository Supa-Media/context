/**
 * The Context plugins panel, as data.
 *
 * Every sentence this panel prints and every decision it makes about what to
 * show lives here rather than in the component, for the reason
 * `plugins/plugins.ts` gives beside it: the wording of a switch that changes
 * what a whole context can do should be reviewable and testable without
 * mounting anything.
 *
 * ## What this half is, next to the other one
 *
 * `plugins.ts` describes plugins read out of a bucket: bundles, verdicts,
 * evidence, a scan that has to be asked for. This describes plugins that ship
 * with the product: no bundle, no verdict, nothing to check — just a name, what
 * it does, and whether its owner has it on.
 *
 * They are drawn on one page because they answer one
 * question. They are kept as two modules because they are two different kinds
 * of fact, and a single "plugin" type that had to carry both would be mostly
 * `null` for whichever half you were holding.
 */

/** One built-in, as the control plane reports it. */
export interface ContextPlugin {
  id: string;
  name: string;
  description: string;
  version: string;
  author: string;
  enabled: boolean;
  defaultEnabled: boolean;
  tools: string[];
  surfaces: string[];
  offMeans: string;
}

export type ContextPluginsView =
  | { state: "loading" }
  | { state: "failed"; reason: string; previous?: ContextPlugin[] }
  | {
      state: "ready";
      plugins: ContextPlugin[];
      /** Set when the settings file could not be read, so every row is on. */
      settingsError: string | null;
      canManage: boolean;
      /** Absent while a change is in flight, so nothing can be pressed twice. */
      actions?: { setEnabled: (id: string, enabled: boolean) => void };
      /** The row currently being written, if any. */
      pending?: string;
    };

/* -------------------------------------------------------------------------- */
/*                                  the copy                                  */
/* -------------------------------------------------------------------------- */

/** "4 on, 1 off", or just the count when nothing has been turned off. */
export function contextCountLabel(plugins: ContextPlugin[]): string {
  const on = plugins.filter((plugin) => plugin.enabled).length;
  const off = plugins.length - on;
  return off === 0 ? `${on} on` : `${on} on, ${off} off`;
}

export function switchLabel(plugin: ContextPlugin): string {
  return plugin.enabled ? "Turn off" : "Turn on";
}

/**
 * What to say when the settings file could not be read.
 *
 * Named rather than swallowed, because every row is then showing a default and
 * not necessarily what somebody set. The reason is the parser's own words.
 */
export function settingsErrorNote(error: string | null): string | null {
  return error === null
    ? null
    : `The plugin settings in this bucket could not be read (${error}), so every plugin below stays ` +
        "on for now. Nothing was changed, and fixing or deleting " +
        ".context/plugins/enabled.json restores your choices.";
}


/** Standalone hosts omit the catalog. Live hosts wait for workspace settings. Settings that never loaded say nothing
 * about the app, so it stays on screen. This is a presentation preference only. The host checks the target workspace
 * again for each tool. */
export function appInstalled(view: ContextPluginsView | undefined, id: string): boolean {
  if (!view) return true;
  if (view.state === "loading") return false;
  const plugins = view.state === "ready" ? view.plugins : view.previous;
  return !plugins || plugins.find(plugin => plugin.id === "context-app-" + id)?.enabled !== false;
}
