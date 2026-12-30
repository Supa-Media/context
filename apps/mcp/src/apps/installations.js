import { bundledApps } from "./catalog.js";

// Workspace installations own capabilities, never the underlying notes. The
// saved schema watermark survives removal. Release bumps alone need no import.
const installations = new Map(bundledApps.map(({ manifest }) => ["context-app-" + manifest.id, manifest]));
export const installationFor = id => installations.get(id);
export const parentOfTools = id => {
  if (!id?.startsWith("context-")) return null;
  const parent = "context-app-" + id.slice("context-".length);
  return installations.has(parent) ? parent : null;
};

export function installationRecord(manifest, previous) {
  if (previous !== undefined && (!previous || typeof previous.version !== "string" || !previous.version ||
      !previous.indexes || typeof previous.indexes !== "object" || Array.isArray(previous.indexes))) {
    throw new Error("The saved app version is incompatible. Repair it before enabling the app.");
  }
  const schemaVersion = previous === undefined ? 1 : previous.schemaVersion;
  if (!Number.isSafeInteger(schemaVersion) || schemaVersion !== manifest.schemaVersion) {
    throw new Error("The app must migrate this workspace before it can be enabled.");
  }
  const indexes = Object.fromEntries(manifest.indexes.map(index => [index.id, index.version]));
  for (const [id, version] of Object.entries(previous?.indexes ?? {})) {
    if (!Number.isSafeInteger(version) || version < 1 || !Object.hasOwn(indexes, id) || version !== indexes[id]) {
      throw new Error("The app index needs a compatible version before it can be enabled.");
    }
  }
  return { version: manifest.version, schemaVersion, indexes };
}

export function compatible(manifest, decisions) {
  try {
    installationRecord(manifest, decisions?.apps?.[manifest.id]);
    return true;
  } catch {
    return false;
  }
}
