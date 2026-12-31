/**
 * What the bundled apps draw over every page (`bundledApps.ts`), a paragraph for each app, as in `bundledScreens.ts`. It
 * loads as Context opens, so an app puts here only what may never be late: that something is recording, and that something
 * was not saved. Everything else goes in `bundledScreens.ts`. Without the app, from `noEverywhere.ts`.
 */

export { NotSavedNotice, RecordingPill } from "@context/meetings/screens/everywhere";
