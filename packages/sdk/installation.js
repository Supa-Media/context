// A migration can only add bindings for shipped views. No callbacks, store,
// note paths or data scans. Callers persist the complete result atomically.
function compatible(ok) {
  if (!ok) throw new Error("The saved app version is incompatible. Repair it before enabling the app.");
}

function data(value, max) {
  if (!value || typeof value !== "object" || ![null, Object.prototype].includes(Object.getPrototypeOf(value))) return false;
  const keys = Reflect.ownKeys(value);
  return keys.length <= max && keys.every(key => {
    const entry = Object.getOwnPropertyDescriptor(value, key);
    return typeof key === "string" && entry.enumerable && Object.hasOwn(entry, "value");
  });
}

function matches(actual, expected) {
  if (!data(actual, 32)) return false;
  const keys = Object.keys(expected);
  return Object.keys(actual).length === keys.length &&
    keys.every(key => Object.hasOwn(actual, key) && actual[key] === expected[key]);
}

function supportedVersion(saved, current) {
  if (typeof saved !== "string" || !/^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/.test(saved)) return false;
  const old = saved.split(".").map(Number);
  const next = current.split(".").map(Number);
  return (old[0] - next[0] || old[1] - next[1] || old[2] - next[2]) <= 0;
}

export function installationRecord(app, saved) {
  const indexes = Object.fromEntries(app.indexes.map(index => [index.id, index.version]));
  const bindings = Object.fromEntries((app.ui?.surfaces ?? []).map(surface => [surface.id, surface.view]));
  const current = { version: app.version, schemaVersion: app.schemaVersion, indexes,
    ...(Object.keys(bindings).length ? { bindings } : {}) };
  if (saved === undefined) return current;
  compatible(data(saved, 4) && ["version", "schemaVersion", "indexes"].every(key => Object.hasOwn(saved, key)) &&
    Object.keys(saved).every(key => ["version", "schemaVersion", "indexes", "bindings"].includes(key)) &&
    supportedVersion(saved.version, app.version) && matches(saved.indexes, indexes));
  let version = saved.schemaVersion;
  compatible(Number.isSafeInteger(version) && version >= 1 && version <= app.schemaVersion);
  const upgraded = new Map();
  if (Object.hasOwn(saved, "bindings")) {
    compatible(data(saved.bindings, 16) && Object.keys(saved.bindings).length > 0);
    for (const [id, view] of Object.entries(saved.bindings)) upgraded.set(id, view);
  }
  for (let n = 0; version < app.schemaVersion; n++) {
    const step = app.migrations?.find(candidate => candidate.from === version);
    if (n >= 16 || !step || step.to !== version + 1) throw new Error("Cannot migrate this installation.");
    for (const id of step.bind) {
      compatible(!upgraded.has(id) && Object.hasOwn(bindings, id));
      upgraded.set(id, bindings[id]);
    }
    version = step.to;
  }
  compatible(matches(Object.fromEntries(upgraded), bindings));
  return current;
}
