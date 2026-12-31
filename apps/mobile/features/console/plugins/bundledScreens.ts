/**
 * The bundled apps' screens (`bundledApps.ts`), a paragraph for each app, so one can be taken out and leave the others
 * (`scripts/without-app.mjs`). An app's are loaded by what draws them, and importing this list loads none. Without the
 * app, from `noScreens.ts`.
 */
/* eslint-disable @typescript-eslint/no-require-imports */

const projects = () => require("@context/projects/screens") as typeof import("@context/projects/screens");
export const folderScreens = {
  get Checks() { return projects().Checks; },
  get items() { return projects().projectsItems; },
  get rebuilt() { return projects().projectsRebuilt; },
  get views() { return projects().projectsViews; },
};

export const meetingScreens = () => require("@context/meetings/screens") as typeof import("@context/meetings/screens");
