// A build without Organization, or with an Organization whose chart can't be read, for as long as `run` takes
// (`src/apps/bindings/parts.js`). `scripts/without-app.mjs` takes the same entry out of a real build.
import { partBindings } from "../../src/apps/bindings/parts.js";

async function swapped(part, run) {
  const kept = partBindings.organization;
  if (part === null) delete partBindings.organization;
  else partBindings.organization = { ...kept, ...part };
  try {
    return await run();
  } finally {
    partBindings.organization = kept;
  }
}

export const withoutOrganization = (run) => swapped(null, run);
export const withOrganization = (parts, run) => swapped(parts, run);
