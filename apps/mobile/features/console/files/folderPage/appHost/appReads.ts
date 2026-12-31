/** What the console's reads call of the app whose folder this is; loaded with them, so it holds no screen. Everything outside the app's own files calls it here, by the SDK's contract (`packages/sdk/folder/app.d.ts`). */
// Passed on, not copied: the app's reads import the SDK's, which load this file, so the value isn't there yet when it is read.
export { projectsReads as appReads } from "../../../plugins/bundledApps";
