// A migration can only add bindings for shipped views and name the index
// versions a release changed. No callbacks, store, note paths or data scans.
// Callers persist the complete result atomically, so a refusal or a lost write
// leaves the saved record as it was and the next attempt starts from it.
function compatible(ok, reason = "its saved record is damaged") {
  if (!ok) throw new Error("The saved app version is incompatible: " + reason + ". Repair it before enabling the app.");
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
  const keys = Object.keys(expected);
  return Object.keys(actual).length === keys.length &&
    keys.every(key => Object.hasOwn(actual, key) && actual[key] === expected[key]);
}

function supportedVersion(saved, current) {
  const old = saved.split(".").map(Number);
  const next = current.split(".").map(Number);
  return (old[0] - next[0] || old[1] - next[1] || old[2] - next[2]) <= 0;
}

// Each step says which version it starts from. A saved index no step accounts
// for is refused, never assumed to be the one this release declares.
function migrateIndexes(indexes, steps) {
  for (const { id, from, to } of steps) {
    compatible((indexes.get(id) ?? null) === from, "index " + id + " is not at the version its migration starts from");
    if (to === null) indexes.delete(id);
    else indexes.set(id, to);
  }
}

export function installationRecord(app, saved) {
  const indexes = Object.fromEntries([...app.indexes, ...(app.sheets ?? [])].map(index => [index.id, index.version]));
  const bindings = Object.fromEntries((app.ui?.surfaces ?? []).map(surface => [surface.id, surface.view]));
  const current = { version: app.version, schemaVersion: app.schemaVersion, indexes,
    ...(Object.keys(bindings).length ? { bindings } : {}) };
  if (saved === undefined) return current;
  compatible(data(saved, 4) && ["version", "schemaVersion", "indexes"].every(key => Object.hasOwn(saved, key)) &&
    Object.keys(saved).every(key => ["version", "schemaVersion", "indexes", "bindings"].includes(key)) &&
    typeof saved.version === "string" && /^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/.test(saved.version) &&
    data(saved.indexes, 32) && Object.values(saved.indexes).every(n => Number.isSafeInteger(n) && n > 0));
  let version = saved.schemaVersion;
  compatible(Number.isSafeInteger(version) && version >= 1);
  compatible(supportedVersion(saved.version, app.version) && version <= app.schemaVersion, "a newer release saved it");
  const upgraded = new Map();
  if (Object.hasOwn(saved, "bindings")) {
    compatible(data(saved.bindings, 16) && Object.keys(saved.bindings).length > 0);
    for (const [id, view] of Object.entries(saved.bindings)) upgraded.set(id, view);
  }
  const migrated = new Map(Object.entries(saved.indexes));
  for (let n = 0; version < app.schemaVersion; n++) {
    const step = app.migrations?.find(candidate => candidate.from === version);
    if (n >= 16 || !step || step.to !== version + 1) throw new Error("Cannot migrate this installation: no upgrade from schema " + version + ".");
    migrateIndexes(migrated, step.indexes ?? []);
    for (const id of step.bind ?? []) {
      compatible(!upgraded.has(id) && Object.hasOwn(bindings, id), "view " + id + " is already bound");
      upgraded.set(id, bindings[id]);
    }
    version = step.to;
  }
  compatible(matches(Object.fromEntries(migrated), indexes), "its indexes changed without a migration");
  compatible(matches(Object.fromEntries(upgraded), bindings), "its views changed without a migration");
  return current;
}
