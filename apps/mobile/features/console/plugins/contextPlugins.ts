/**
 * The Apps page's switches, as data.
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
 * They were one page until 2026-12-30, when Dev2 gave Context's own apps a page
 * without the vault's plugins on it. They are kept as two modules because they are two different kinds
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
  | { state: "failed"; reason: string }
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
      /** The switch whose last change was not saved, and why. It still shows what the workspace says. */
      changeError?: { id: string; words: string };
    };

/* -------------------------------------------------------------------------- */
/*                                  the copy                                  */
/* -------------------------------------------------------------------------- */

/** "4 on, 1 off", or one half alone where the other is empty. */
export function contextCountLabel(plugins: ContextPlugin[]): string {
  const on = plugins.filter((plugin) => plugin.enabled).length;
  const off = plugins.length - on;
  if (off === 0) return `${on} on`;
  return on === 0 ? `${off} off` : `${on} on, ${off} off`;
}

/** An app's own switch. The rest of the catalog only decides what connected assistants can use. */
const APP = "context-app-";

/** One app, and the switch for what assistants may do with it where it has one and is on. */
export interface AppSwitches {
  app: ContextPlugin;
  assistants: ContextPlugin | null;
}

/** The Apps page's two groups. An app's assistants switch is drawn under the app, never in the second group. */
export function appsAndTools(plugins: ContextPlugin[]): { apps: AppSwitches[]; tools: ContextPlugin[] } {
  const toolsOf = (app: ContextPlugin) => "context-" + app.id.slice(APP.length);
  const apps = plugins
    .filter((plugin) => plugin.id.startsWith(APP))
    .map((app) => ({ app, assistants: plugins.find((plugin) => plugin.id === toolsOf(app)) ?? null }));
  const drawn = new Set(apps.flatMap(({ app }) => [app.id, toolsOf(app)]));
  return { apps, tools: plugins.filter((plugin) => !drawn.has(plugin.id)) };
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
    : `This workspace's app settings could not be read (${error}), so everything stays on for now. ` +
        "Nothing was changed, and fixing or deleting .context/plugins/enabled.json restores your choices.";
}


/** Standalone hosts omit the catalog. Live hosts wait for workspace settings. Settings that never loaded say nothing
 * about the app, so it stays on screen. This is a presentation preference only. The host checks the target workspace
 * again for each tool. */
export function appInstalled(view: ContextPluginsView | undefined, id: string): boolean {
  if (!view) return true;
  if (view.state === "loading") return false;
  return view.state === "failed" || view.plugins.find(plugin => plugin.id === APP + id)?.enabled !== false;
}
