/**
 * The gateway tests that count rows, and the changes that run them. One counts what each common request reads in a workspace
 * the size of a busy real one; the others, what each thing an app does reads and writes. They bundle the gateway from a
 * string, so no import links them to a change: any change the workspace object is built from runs them all (about 4 to 6
 * seconds each).
 */
const REQUEST_ROWS = "apps/mcp/test/requestRows.workerd.test.mjs";
const PROJECT_COSTS = "apps/mcp/test/projectCosts.workerd.test.mjs";
const AREA_COSTS = "apps/mcp/test/areaCosts.workerd.test.mjs";

/** Projects' own queries run in the app, so a change there reaches its costs by folder, and the gateway's integration suite too. */
export const COSTS_FOLDERS = /^packages\/(?:projects|sdk)\/.*\.js$/;

/** What an app runs outside the object, which a change to the object never reaches: found by name. */
const OUTSIDE_THE_OBJECT = [
  [COSTS_FOLDERS, PROJECT_COSTS],
  // Orienting in an area, `manage area` and the area panel's route run in the gateway.
  [/^apps\/mcp\/src\/(?:orient\/area|http\/areaRoutines|tools\/notes\/(?:setArea|area|bot|noteChange))/, AREA_COSTS],
];

/** The cost tests a change runs. `object` says it reaches the workspace object. */
export function costTests(changed, object) {
  if (object) return [REQUEST_ROWS, PROJECT_COSTS, AREA_COSTS];
  return OUTSIDE_THE_OBJECT.filter(([files]) => changed.some((file) => files.test(file))).map(([, test]) => test);
}
