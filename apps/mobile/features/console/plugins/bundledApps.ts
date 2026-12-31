/**
 * The apps this console ships with: what each says of itself and what the console's reads call of it, loaded when the
 * console opens. Their screens are in `bundledScreens.ts`, so opening the console loads none. New imports of an app's
 * package go in these two files only (`docs/decisions/app-and-console/app-removal.md`). They hold wiring and no rule of
 * any app.
 */
export { projectsPresentation } from "@context/projects/presentation";
export { readProjectIndex } from "@context/projects/projectDirectory";
export { projectsReads } from "@context/projects/screens/logic/reads";
