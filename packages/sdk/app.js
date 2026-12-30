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

function list(key, items, max, parse) {
  check(Array.isArray(items) && items.length <= max && Reflect.ownKeys(items).length === items.length + 1, key);
  const result = Array.from({ length: items.length }, (_, i) => parse(read(items, i)));
  check(new Set(result.map(item => typeof item === "string" ? item : item.id)).size === result.length, key);
  return Object.freeze(result);
}

const identifier = id => typeof id === "string" && /^[a-z][a-z0-9_.-]{0,63}$/.test(id);
const versionNumber = n => Number.isSafeInteger(n) && n > 0;
const label = s => typeof s === "string" && s.length > 0 && s.length <= 128 && s.trim() === s && !/[\x00-\x1f]/.test(s);

/** Validate and snapshot an app's declarations. Only the host can grant access. */
export function defineApp(input) {
  const app = record(input, ["id", "name", "version", "schemaVersion", "permissions", "indexes", "actions", "views"]);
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
    const index = record(item, scoped ? ["id", "version", "fields", "scope"] : ["id", "version", "fields"]);
    if (scoped) check(index.scope === "workspace" && app.permissions.includes("notes.read"), "index scope");
    check(identifier(index.id) && versionNumber(index.version), "index");
    index.fields = list("fields", index.fields, 32, field => {
      check(label(field), "field");
      return field;
    });
    check(index.fields.length, "fields");
    return Object.freeze(index);
  });
  app.actions = list("actions", app.actions, 64, item => {
    const action = record(item, ["id", "mcp", "permission"]);
    check(identifier(action.id) && app.permissions.includes(action.permission), "action");
    action.mcp = Object.freeze(record(action.mcp, ["tool"]));
    check(identifier(action.mcp.tool), "tool");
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
