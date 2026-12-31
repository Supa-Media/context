import { isAppId } from "./appId.js";

function check(ok, key) {
  if (!ok) throw new TypeError("Invalid app manifest " + key);
}

// Read only own data properties. A manifest carries no handlers or getters.
function read(value, key) {
  const entry = Object.getOwnPropertyDescriptor(value, key);
  check(entry?.enumerable && Object.hasOwn(entry, "value"), key);
  return entry.value;
}

function record(value, keys) {
  check(value && typeof value === "object" && [null, Object.prototype].includes(Object.getPrototypeOf(value)) &&
    Reflect.ownKeys(value).length === keys.length, "object");
  return Object.fromEntries(keys.map(key => [key, read(value, key)]));
}

function list(key, items, max, parse, identity = item => typeof item === "string" ? item : item.id) {
  check(Array.isArray(items) && items.length <= max && Reflect.ownKeys(items).length === items.length + 1, key);
  const result = Array.from({ length: items.length }, (_, i) => parse(read(items, i)));
  check(new Set(result.map(identity)).size === result.length, key);
  return Object.freeze(result);
}

const identifier = id => typeof id === "string" && /^[a-z][a-z0-9_.-]{0,63}$/.test(id);
const versionNumber = n => Number.isSafeInteger(n) && n > 0;
const label = s => typeof s === "string" && s.length > 0 && s.length <= 128 && s.trim() === s && !/[\x00-\x1f]/.test(s);

const property = key => typeof key === "string" && /^[A-Za-z][A-Za-z0-9_. -]{0,63}$/.test(key) &&
  key.trim() === key && !Object.hasOwn(Object.prototype, key);

function workspaceDeclaration(index) {
  const equals = index.where != null && Object.hasOwn(index.where, "value");
  const where = record(index.where, equals ? ["field", "op", "value"] : ["field", "op"]);
  check(property(where.field), "where field");
  if (equals) check(where.op === "equals" && label(where.value), "where value");
  else check(where.op === "present" || (where.op === "workspaceId" && where.field === "id"), "where op");
  index.where = Object.freeze(where);
  check(index.fields.every(property) || (index.fields.length === 1 && index.fields[0] === "*"), "projection");
  const order = record(index.orderBy, ["field", "direction"]);
  check(["path", "updatedAt"].includes(order.field) && ["asc", "desc"].includes(order.direction), "orderBy");
  index.orderBy = Object.freeze(order);
  index.include = list("include", index.include, 1, field => {
    check(field === "lifecycle", "include");
    return field;
  });
}

// The types a sheet's own columns have (`shared/src/texShared/sheetCsv.cjs`), less the one that holds comments.
const sheetTypes = ["text", "number", "usd", "date", "person", "select", "multiselect", "checkbox", "link"];
const cellValue = value => label(value) && value === value.toLowerCase() && !value.includes("(");

// A CSV file the app uses: its name, its row ID column, and the columns the app owns. `sheets.js` reads one.
function sheetDeclaration(app, item) {
  const sheet = record(item, ["id", "version", "file", "key", "columns"]);
  check(identifier(sheet.id) && versionNumber(sheet.version) && app.permissions.includes("notes.read"), "sheet");
  check(typeof sheet.file === "string" && /^[a-z][a-z0-9-]{0,59}\.csv$/.test(sheet.file), "sheet file");
  sheet.columns = list("sheet columns", sheet.columns, 40, entry => {
    const column = record(entry, ["name", "type", ...["required", "removable", "values", "reasons", "lookup"].filter(key => entry != null && Object.hasOwn(entry, key))]);
    // One spelling a column, as `sheets.js` compares them: never a space or a dash.
    check(typeof column.name === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(column.name) && !Object.hasOwn(Object.prototype, column.name), "sheet column");
    check(sheetTypes.includes(column.type), "sheet column type");
    for (const key of ["required", "removable", "reasons", "lookup"]) check(!Object.hasOwn(column, key) || column[key] === true, "sheet column " + key);
    if (Object.hasOwn(column, "values")) {
      column.values = list("sheet values", column.values, 40, value => {
        check(cellValue(value), "sheet value");
        return value;
      });
      check(column.values.length > 0 && (column.type === "text" || column.type === "select"), "sheet values");
    }
    check(!column.reasons || column.values, "sheet column reasons");
    check(!column.removable || !column.required, "sheet column removable");
    return Object.freeze(column);
  }, column => column.name);
  const key = sheet.columns.find(column => column.name === sheet.key);
  check(key?.type === "text" && key.required === true && !key.values && !key.lookup, "sheet key");
  check(sheet.columns.filter(column => column.lookup).length <= 4, "sheet lookups");
  return Object.freeze(sheet);
}

const versionOrNone = n => n === null || versionNumber(n);

// `from: null` adds an index and `to: null` retires one.
function indexChange(item) {
  const change = record(item, ["id", "from", "to"]);
  check(identifier(change.id) && versionOrNone(change.from) && versionOrNone(change.to), "migration index");
  check(change.from !== null || change.to !== null, "migration index");
  return Object.freeze(change);
}

function migrationSteps(app) {
  const bound = new Set();
  const steps = list("migrations", app.migrations, 16, item => {
    const kinds = ["bind", "indexes"].filter(key => item != null && Object.hasOwn(item, key));
    const step = record(item, ["from", "to", ...kinds]);
    check(kinds.length && versionNumber(step.from) && step.to === step.from + 1 && step.to <= app.schemaVersion, "migration");
    if (kinds.includes("bind")) step.bind = list("bind", step.bind, 16, id => {
      check(!bound.has(id) && app.ui?.surfaces.some(s => s.id === id), "migration surface");
      bound.add(id);
      return id;
    });
    if (kinds.includes("indexes")) step.indexes = list("migration indexes", step.indexes, 32, indexChange);
    check(kinds.every(key => step[key].length), "migration");
    return Object.freeze(step);
  }, step => step.from);
  // Followed in order, the changes must end at the versions declared now. A
  // version only goes up, even past a retirement, so an old caller asking for
  // a number can never be given a later declaration that reused it.
  const reached = new Map();
  const highest = new Map();
  for (const { indexes = [] } of [...steps].sort((a, b) => a.from - b.from)) {
    for (const { id, from, to } of indexes) {
      check(!reached.has(id) || reached.get(id) === from, "migration index");
      const top = Math.max(highest.get(id) ?? 0, from ?? 0);
      check(to === null || to > top, "migration index");
      highest.set(id, Math.max(top, to ?? 0));
      reached.set(id, to);
    }
  }
  for (const [id, to] of reached) check(([...app.indexes, ...(app.sheets ?? [])].find(index => index.id === id)?.version ?? null) === to, "migration index");
  return steps;
}

// Something only an app's own screens ask for. It can't change anything, and
// it names the tool call that gives an agent the same answer.
function appOnlyAction(item) {
  const action = record(item, ["id", "agent", "permission"]);
  check(action.permission === "notes.read", "app-only action");
  const agent = record(action.agent, ["tool", "args"]);
  check(identifier(agent.tool) && agent.args && typeof agent.args === "object", "agent call");
  const args = record(agent.args, Reflect.ownKeys(agent.args));
  check(Object.entries(args).every(([key, value]) => identifier(key) && label(value)), "agent call");
  action.agent = Object.freeze({ tool: agent.tool, args: Object.freeze(args) });
  return action;
}

/** Validate and snapshot an app's declarations. Only the host can grant access. */
export function defineApp(input) {
  const app = record(input, ["id", "name", "version", "schemaVersion", "permissions", "indexes", "actions", "views",
    ...["hooks", "ui", "migrations", "sheets"].filter(key => input != null && Object.hasOwn(input, key))]);
  check(isAppId(app.id), "id");
  check(label(app.name), "name");
  check(typeof app.version === "string" && /^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/.test(app.version), "version");
  check(versionNumber(app.schemaVersion), "schemaVersion");
  app.permissions = list("permissions", app.permissions, 2, permission => {
    check(permission === "notes.read" || permission === "notes.write", "permission");
    return permission;
  });
  app.indexes = list("indexes", app.indexes, 32, item => {
    const scoped = item != null && Object.hasOwn(item, "scope");
    const index = record(item, scoped ? ["id", "version", "fields", "scope", "where", "orderBy", "include"] : ["id", "version", "fields"]);
    if (scoped) check(index.scope === "workspace" && app.permissions.includes("notes.read"), "index scope");
    check(identifier(index.id) && versionNumber(index.version), "index");
    index.fields = list("fields", index.fields, 32, field => {
      check(label(field), "field");
      return field;
    });
    check(index.fields.length, "fields");
    if (scoped) workspaceDeclaration(index);
    return Object.freeze(index);
  });
  if (Object.hasOwn(app, "sheets")) {
    app.sheets = list("sheets", app.sheets, 8, item => sheetDeclaration(app, item));
    check(new Set(app.sheets.map(sheet => sheet.file)).size === app.sheets.length, "sheet file");
    // Kept, upgraded and retired as an index is, so the two share one list of IDs and versions.
    check(app.indexes.length + app.sheets.length <= 32 && !app.sheets.some(({ id }) => app.indexes.some(index => index.id === id)), "sheets");
  }
  if (Object.hasOwn(app, "hooks")) {
    const stages = ["checkSave", "prepareSave", "sheetSaved", "appSaved", "toolSaved", "noteCopied"];
    app.hooks = list("hooks", app.hooks, stages.length, stage => {
      check(stages.includes(stage) && app.permissions.includes("notes.write"), "hook");
      return stage;
    });
  }
  app.actions = list("actions", app.actions, 64, item => {
    const appOnly = item != null && Object.hasOwn(item, "agent");
    const action = appOnly ? appOnlyAction(item)
      : record(item, ["id", "mcp", "permission", ...(item != null && Object.hasOwn(item, "whenOff") ? ["whenOff"] : [])]);
    // Still offered while the app is switched off, as nothing else of it is. Taking the app out takes it too.
    check(!Object.hasOwn(action, "whenOff") || action.whenOff === true, "whenOff");
    check(identifier(action.id) && app.permissions.includes(action.permission), "action");
    if (appOnly) return Object.freeze(action);
    const optional = ["family", "carrier", "tier"].filter(k => action.mcp != null && Object.hasOwn(action.mcp, k));
    const mcp = record(action.mcp, ["tool", ...optional]);
    check(identifier(mcp.tool), "tool");
    if (optional.includes("family")) {
      const families = action.permission === "notes.read" ? ["manage"] : ["manage", "write"];
      check(families.includes(mcp.family), "tool family");
    }
    if (optional.includes("carrier")) {
      check(mcp.carrier === "write_note" && mcp.family === "write" && !optional.includes("tier"), "carrier");
    }
    if (optional.includes("tier")) check(mcp.tier === "private", "tool tier");
    action.mcp = Object.freeze(mcp);
    return Object.freeze(action);
  });
  app.views = list("views", app.views, 64, item => {
    const indexed = item != null && Object.hasOwn(item, "index");
    const view = record(item, indexed ? ["id", "index"] : ["id"]);
    check(identifier(view.id), "view");
    if (indexed) {
      check(app.permissions.includes("notes.read"), "view permission");
      check(app.indexes.some(index => index.id === view.index && !index.scope), "view index");
    }
    return Object.freeze(view);
  });
  if (Object.hasOwn(app, "ui")) {
    const hasTools = app.actions.some(action => action.mcp);
    const ui = record(app.ui, ["description", "offMeans", "surfaces", ...(hasTools ? ["tools"] : []),
      ...(app.ui != null && Object.hasOwn(app.ui, "startsOff") ? ["startsOff"] : [])]);
    // Off until a workspace's owner turns it on. Left out, an app starts on.
    check(!Object.hasOwn(ui, "startsOff") || ui.startsOff === true, "startsOff");
    const copy = text => typeof text === "string" && text.trim() && text.length <= 512 && !/[\x00-\x1f]/.test(text);
    check(copy(ui.description) && copy(ui.offMeans), "settings");
    if (hasTools) {
      const tools = record(ui.tools, ["description", "offMeans"]);
      check(copy(tools.description) && copy(tools.offMeans), "tools settings");
      ui.tools = Object.freeze(tools);
    }
    const roles = new Set();
    ui.surfaces = list("surfaces", ui.surfaces, 16, item => {
      const folder = item != null && Object.hasOwn(item, "role");
      const surface = record(item, folder ? ["id", "view", "role"] : ["id", "view"]);
      check(identifier(surface.id) && app.views.some(view => view.id === surface.view), "surface");
      if (folder) {
        check(isAppId(surface.role) && app.permissions.includes("notes.read") && !roles.has(surface.role), "folder role");
        roles.add(surface.role);
      }
      return Object.freeze(surface);
    });
    app.ui = Object.freeze(ui);
  }
  if (Object.hasOwn(app, "migrations")) app.migrations = migrationSteps(app);
  return Object.freeze(app);
}

/** Resolve a declared projection locally. The host still authorizes each notes.query. */
export function noteViewQuery(app, id) {
  const view = app.views.find(view => view.id === id);
  if (!view) throw new TypeError("Unknown app view");
  const index = Object.hasOwn(view, "index") && app.indexes.find(index => index.id === view.index);
  if (!index || !app.permissions.includes("notes.read")) throw new TypeError("Expected a readable note view");
  return Object.freeze({ app: app.id, select: index.fields });
}
