/**
 * The Projects page redesign (Urkel, 2026-12-04; doc:
 * projects/standardized-ui/projects-page-redesign.md in @supa), behind the
 * `projects.redesign` feature flag while Seyi tries it. On, a projects page
 * leads with how many projects there are and where (`ProjectCounts`), each
 * Board column says its count in its own tint, and a card or row shows its
 * rank (`priority: 3`, 1 = top), its percent (`percent: 80`) and its owner's
 * face and name, ranked projects first.
 *
 * `FolderPage` reads the flag once per draw (`useProjectsRedesign`) and sets
 * `projectsLook.redesign` while it draws the Projects folder's own rows, so a
 * project's tasks keep their `p0` to `p3` look; the components it draws and
 * the pure sort and face helpers read it. The `/e2e-fixture?screen=projects&redesign=1` mock
 * forces it on, with no account behind it to hold the flag.
 */

import { useFlagWhereConnected } from "../../../flags/useFlag";

export const PROJECTS_REDESIGN_FLAG = "projects.redesign";

export const projectsLook: { redesign: boolean; forced: boolean | null } = { redesign: false, forced: null };

/** For a fixture: the look, whatever the flag says. */
export function setProjectsRedesign(on: boolean): void {
  projectsLook.forced = on;
}

/** Whether this page draws the redesign: the flag, unless a fixture forced it. */
export function useProjectsRedesign(): boolean {
  const flag = useFlagWhereConnected(PROJECTS_REDESIGN_FLAG);
  return projectsLook.forced ?? flag;
}
