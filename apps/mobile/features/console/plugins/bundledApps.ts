/**
 * The apps this console ships with: what each says of itself and what the console's reads call of it, loaded when the
 * console opens. Their screens are in `bundledScreens.ts`, so opening the console loads none. New imports of an app's
 * package go in these two files only (`docs/decisions/app-and-console/app-removal.md`). They hold wiring and no rule of
 * any app. Without the app, what is here comes from `noApps.ts`, which names the same things.
 */
export { projectsPresentation as folderPresentation } from "@context/projects/presentation";
export { readProjectIndex as readFolderIndex } from "@context/projects/projectDirectory";
export { projectsReads as folderReads } from "@context/projects/screens/logic/reads";

export { areasPresentation } from "@context/areas/presentation";

export { botsPresentation } from "@context/bots/presentation";

export { mailPresentation } from "@context/mail/presentation";

export { organizationPresentation } from "@context/organization/presentation";

export { meetingsPresentation as recordingPresentation } from "@context/meetings/presentation";
