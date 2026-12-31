/**
 * WHAT MEETINGS DECLARES — `manifest.js`, held to what the package reads today. Its tools' switch and its install
 * record are held by `scripts/sdkUnregisteredApps.test.mjs`.
 */

import { settingsFor } from "../../sdk/ui.js";
import { meetingsApp } from "../manifest.js";
import { queryMeetingPage } from "../src/directory.js";

export function run(check) {
  const settings = settingsFor(meetingsApp);
  check("manifest: the app and its tools start on", settings.length === 2 && settings.every((setting) => setting.defaultEnabled));
  check("manifest: both switches say what turning them off does", settings.every((setting) => setting.offMeans.length > 0));
  check("manifest: no surface takes a folder over", meetingsApp.ui.surfaces.every((surface) => surface.role === undefined));

  let asked;
  queryMeetingPage({ table: () => ({ query: (query) => (asked = query) }) }, "meetings");
  const [index] = meetingsApp.indexes;
  check("manifest: the index finds the notes the list finds", index.where.field === "type" && index.where.value === asked.where.type);
  check("manifest: the index holds every fact the list reads, and the project",
    [...index.fields].sort().join() === [...asked.select, "project"].sort().join(), index.fields.join());
}
