// Settings, the demo and the live gateway all use the same rows. A host
// supplies its own trusted renderers. A workspace can only switch them on or
// off. An app may start off; its tools then follow it, so they come on with it.
export function settingsFor({ id, name, version, actions, ui }) {
  if (!ui) throw new TypeError("Missing app settings");
  const settings = [{
    id: "app-" + id, name, version, description: ui.description, offMeans: ui.offMeans,
    surfaces: actions.length ? ["Console", "Connected assistants"] : ["Console"], tools: [],
    defaultEnabled: ui.startsOff !== true,
  }];
  if (actions.length) settings.push({
    id, name: name + " tools", version, description: ui.tools.description, offMeans: ui.tools.offMeans,
    surfaces: ["Connected assistants"], tools: actions.map(action => action.mcp.tool),
    defaultEnabled: true,
  });
  return settings;
}

export function registerUI(apps) {
  const folders = new Map();
  const surfaces = new Map();
  const ids = new Set();
  const settings = apps.flatMap(app => {
    const rows = settingsFor(app);
    for (const row of rows) {
      if (ids.has(row.id)) throw new TypeError("Duplicate app settings " + row.id);
      ids.add(row.id);
    }
    for (const { id, view, role } of app.ui.surfaces) {
      const key = app.id + "/" + id;
      if (surfaces.has(key) || (role && folders.has(role))) throw new TypeError("Duplicate app surface " + key);
      const binding = Object.freeze({ app: app.id, view });
      surfaces.set(key, binding);
      if (role) folders.set(role, binding);
    }
    return rows;
  });
  return Object.freeze({
    settings,
    folder: role => folders.get(role),
    surface: (app, id) => surfaces.get(app + "/" + id),
  });
}
