/**
 * The Projects page redesign (Urkel, 2026-12-04; doc:
 * projects/standardized-ui/projects-page-redesign.md in @supa). Launched for
 * everyone on 2026-12-05 (Seyi, 9:33 AM ET). A Board column says its count
 * plainly, and a card or row shows its rank (`priority: 3`, 1 = top) as a
 * Pill, its percent (`percent: 80`) as text and its owner's face, ranked
 * projects first.
 *
 * `FolderPage` reads `useProjectsRedesign` once per draw and sets
 * `projectsLook.redesign` while it draws the Projects folder's own rows, so a
 * project's tasks keep their `p0` to `p3` look; the components it draws and
 * the pure sort and face helpers read it. Tests and the `/e2e-fixture?screen=projects` mock (without `redesign=1`) can still force the old look off.
 */

export const projectsLook: { redesign: boolean; forced: boolean | null } = { redesign: false, forced: null };

/** For a fixture or a test: the look, whatever the launch default says. */
export function setProjectsRedesign(on: boolean): void {
  projectsLook.forced = on;
}

/** Whether this page draws the redesign: on for everyone, unless a fixture forced it. */
export function useProjectsRedesign(): boolean {
  return projectsLook.forced ?? true;
}
