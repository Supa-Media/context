/**
 * What apps offer each other, and the one list of it, `offered.json`.
 *
 * An offer is a promise: another app's screen may already use it. So the list only grows. An action changes its name by
 * listing the old one in `was`, and an offered column never changes its name or type, because people's notes hold it:
 * offer a new column beside it. `scripts/sdk-offers.mjs` writes the list and compares it with the one on main.
 */
import { check, identifier, list, property, record } from "./declare.js";
import { isAppId } from "./appId.js";

const COLUMN_TYPES = ["text", "list"];
const has = (item, key) => item != null && Object.hasOwn(item, key);

/** The app an action's public name belongs to: `projects` in `projects.create`. */
export const appOf = id => id.slice(0, id.indexOf("."));

function actionName(id) {
  check(identifier(id) && isAppId(appOf(id)) && id.length > appOf(id).length + 1, "offered action");
  return id;
}

function namedOffer(app, item, fields) {
  const offer = record(item, ["id", ...fields, ...(has(item, "was") ? ["was"] : [])]);
  check(appOf(actionName(offer.id)) === app.id, "offer name");
  if (has(offer, "was")) {
    // Names of this app, which none of its other offers has: `offeredBy` looks across apps.
    offer.was = list("offer was", offer.was, 16, actionName);
    check(offer.was.length > 0 && offer.was.every(name => appOf(name) === app.id && name !== offer.id), "offer was");
  }
  return offer;
}

function offeredAction(app, item) {
  const action = namedOffer(app, item, ["permission"]);
  check(app.permissions.includes(action.permission), "offer permission");
  return Object.freeze(action);
}

export function emitDeclarations(app) {
  check(app.permissions.includes("notes.read"), "emits permission");
  return list("emits", app.emits, 16, item => {
    const signal = namedOffer(app, item, ["about", "data"]);
    check(signal.about === "note", "signal about");
    const names = Reflect.ownKeys(signal.data);
    check(names.length <= 8 && names.every(name => identifier(name) && property(name)), "signal data names");
    const data = record(signal.data, names);
    check(names.every(name => data[name] === "note"), "signal data type");
    signal.data = Object.freeze(data);
    return Object.freeze(signal);
  });
}

export function listenDeclarations(app) {
  check(app.permissions.includes("notes.read"), "listens permission");
  return list("listens", app.listens, 64, item => {
    const signal = record(item, ["id"]);
    check(appOf(actionName(signal.id)) !== app.id, "listens");
    return Object.freeze(signal);
  });
}

function offeredFolder(app, item) {
  const folder = columnsOf(record(item, ["folder", "columns", ...(has(item, "filter") ? ["filter"] : [])]));
  check(app.ui?.surfaces.some(surface => surface.role === folder.folder), "offered folder");
  return Object.freeze(folder);
}

/** The offer with its columns, and the ones that find rows, checked. */
function columnsOf(folder) {
  const names = folder.columns && typeof folder.columns === "object" ? Reflect.ownKeys(folder.columns) : [];
  const columns = record(folder.columns, names);
  check(names.length > 0 && names.length <= 32 && names.every(property), "offered columns");
  check(names.every(name => COLUMN_TYPES.includes(columns[name])), "offered column type");
  folder.columns = Object.freeze(columns);
  if (has(folder, "filter")) {
    folder.filter = list("offer filter", folder.filter, 8, name => {
      check(has(columns, name) && columns[name] === "text", "offer filter");
      return name;
    });
    check(folder.filter.length > 0, "offer filter");
  }
  return folder;
}

/** The public name of an offered index, `meetings.notes`: its own ID, so an index others use keeps it. */
export const indexName = (app, index) => `${app.id}.${index}`;

// Notes from anywhere in the workspace, found by the app's own index. `title` is every note's: its property, or else its
// heading. The value the index holds its notes by is the app's business, so it can't be offered.
function offeredIndex(app, item) {
  const offer = columnsOf(record(item, ["index", "columns", "filter"]));
  const index = app.indexes.find(entry => entry.id === offer.index);
  check(index?.scope === "workspace" && index.where.op !== "workspaceId", "offered index");
  check(Object.keys(offer.columns).every(name => name !== index.where.field &&
    (name === "title" || index.fields[0] === "*" || index.fields.includes(name))), "offered columns");
  check(offer.filter?.every(name => name !== "title"), "offer filter");
  return Object.freeze(offer);
}

const kindOf = item => ["folder", "index"].find(kind => has(item, kind)) ?? "id";
const nameOf = item => item.id ?? item.folder ?? "index " + item.index;

export const offerDeclarations = app => list("offers", app.offers, 64,
  item => ({ folder: offeredFolder, index: offeredIndex, id: offeredAction })[kindOf(item)](app, item), nameOf);

export const useDeclarations = app => list("uses", app.uses, 64, item => {
  const kind = kindOf(item);
  const use = record(item, [kind]);
  if (kind === "index") {
    check(appOf(actionName(use.index)) !== app.id, "use");
    return Object.freeze(use);
  }
  if (use.folder === undefined) check(appOf(actionName(use.id)) !== app.id, "use");
  else check(isAppId(use.folder) && !app.ui?.surfaces.some(surface => surface.role === use.folder), "use");
  return Object.freeze(use);
}, nameOf);

const sorted = entries => Object.fromEntries([...entries].sort(([a], [b]) => a < b ? -1 : 1));

/**
 * Everything `apps` offer, as `offered.json` holds it. A column's type is a key and not a value, because TypeScript
 * keeps a JSON file's keys as they are written and reads every value as any text at all.
 */
export function offeredBy(apps) {
  const actions = new Map();
  const folders = new Map();
  const indexes = new Map();
  const signals = new Map();
  const taken = new Set();
  function reserve({ id, was = [] }) {
    for (const name of [id, ...was]) {
      if (taken.has(name)) throw new TypeError("Two offers have the name " + name);
      taken.add(name);
    }
    return was.length ? { was: [...was].sort() } : {};
  }
  const columns = offer => ({ columns: sorted(Object.entries(offer.columns).map(([name, type]) =>
    [name, { [type]: true, ...(offer.filter?.includes(name) ? { filter: true } : {}) }])) });
  for (const [app, offer] of apps.flatMap(app => (app.offers ?? []).map(offer => [app, offer]))) {
    if (offer.folder !== undefined) {
      if (folders.has(offer.folder)) throw new TypeError("Two apps offer the folder " + offer.folder);
      folders.set(offer.folder, columns(offer));
      continue;
    }
    if (offer.index !== undefined) {
      const name = indexName(app, offer.index);
      reserve({ id: name });
      indexes.set(name, columns(offer));
      continue;
    }
    actions.set(offer.id, { permission: offer.permission, ...reserve(offer) });
  }
  for (const signal of apps.flatMap(app => app.emits ?? [])) {
    const data = sorted(Object.entries(signal.data).map(([name, type]) => [name, { [type]: true }]));
    signals.set(signal.id, { about: signal.about, data, ...reserve(signal) });
  }
  return { actions: sorted(actions), folders: sorted(folders), indexes: sorted(indexes), ...(signals.size ? { signals: sorted(signals) } : {}) };
}

/** The name an action or signal has now, given that name or one it used to have. Undefined for one nobody offers. */
export function currentName(offered, id, kind = "actions") {
  const offers = offered[kind] ?? {};
  if (Object.hasOwn(offers, id)) return id;
  return Object.keys(offers).find(name => offers[name].was?.includes(id));
}

/** What `after` takes back of what `before` promised, one sentence each. */
export function brokenPromises(before, after) {
  const broken = [];
  for (const kind of ["actions", "signals"]) {
    for (const [id, offer] of Object.entries(before[kind] ?? {})) {
      const now = currentName(after, id, kind);
      const { was = [] } = offer;
      for (const name of [id, ...was]) {
        const found = currentName(after, name, kind);
        if (found === undefined) {
          broken.push(`${name} is offered to other apps and is gone. If it has a new name, keep this one: was: ["${name}"].`);
        } else if (found !== now) {
          broken.push(`${name} was another name for ${id} and is now ${found}. Give the new offer a name nobody has had.`);
        }
      }
      if (now === undefined) continue;
      if (kind === "actions" && offer.permission === "notes.read" && after.actions[now].permission !== "notes.read") {
        broken.push(`${now} was for every reader and now needs notes.write, so it would disappear for some. Offer a new action beside it.`);
      }
      if (kind === "signals") {
        for (const name of Object.keys(offer.data)) {
          if (!has(after.signals[now].data, name)) broken.push(`${now} no longer sends ${name}, which other apps may need.`);
        }
      }
    }
  }
  // A list from before indexes were offered has none.
  for (const [kind, folder, { columns }] of ["folders", "indexes"].flatMap(kind => Object.entries(before[kind] ?? {}).map(entry => [kind, ...entry]))) {
    const now = Object.hasOwn(after[kind] ?? {}, folder) ? after[kind][folder].columns : null;
    if (!now) {
      broken.push(`The ${folder} ${kind === "folders" ? "folder" : "index"} is offered to other apps and is gone.`);
      continue;
    }
    for (const [name, type] of Object.entries(columns)) {
      const [was] = Object.keys(type);
      if (!Object.hasOwn(now, name)) broken.push(`${folder}'s column ${name} is offered to other apps and is gone. Offer a new column beside it instead.`);
      else if (!Object.hasOwn(now[name], was)) broken.push(`${folder}'s column ${name} was ${was} and is now ${Object.keys(now[name])[0]}. Offer a new column beside it instead.`);
      else if (type.filter && !now[name].filter) broken.push(`${folder}'s column ${name} is offered as a filter and no longer is. Lists that find their rows by it would stop working.`);
    }
  }
  return broken;
}
