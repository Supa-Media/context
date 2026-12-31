/**
 * The apps this console ships with: what each says of itself, read when the console opens. Their screens are in
 * `bundledScreens.ts`, so opening the console loads none. New imports of an app's package go in these two files only
 * (`docs/decisions/app-and-console/app-removal.md`). They hold wiring and no rule of any app.
 */
export { projectsPresentation } from "@context/projects/presentation";
