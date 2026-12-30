/**
 * The apps this console ships with. It is the only file here that names an app's package, so taking an app out is an
 * edit to this file (`docs/decisions/app-and-console/app-removal.md`). It holds wiring and no rule of any app.
 */
export { projectsPresentation } from "@context/projects/presentation";
export { Checks as ProjectChecks } from "@context/projects/screens";
