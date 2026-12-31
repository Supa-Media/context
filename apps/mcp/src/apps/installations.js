import { installationRecord } from "../../../../packages/sdk/installation.js";
import { bundledApps } from "./catalog.js";

// Workspace installations own capabilities, never the underlying notes. The
// saved schema watermark survives removal. Release bumps alone need no import.
const installations = new Map(bundledApps.map(({ manifest }) => ["context-app-" + manifest.id, manifest]));
/** @type {(id: string) => ReturnType<typeof import("../../../../packages/sdk/app.js").defineApp> | undefined} */
export const installationFor = id => installations.get(id);
export const parentOfTools = id => {
  if (!id?.startsWith("context-")) return null;
  const parent = "context-app-" + id.slice("context-".length);
  return installations.has(parent) ? parent : null;
};

export { installationRecord };

export const savedInstallation = (decisions, id) =>
  decisions?.apps && Object.hasOwn(decisions.apps, id) ? decisions.apps[id] : undefined;

export function compatible(manifest, decisions) {
  try {
    installationRecord(manifest, savedInstallation(decisions, manifest.id));
    return true;
  } catch {
    return false;
  }
}
