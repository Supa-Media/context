/**
 * The Projects page redesign (Urkel, 2026-12-04; doc:
 * projects/standardized-ui/projects-page-redesign.md in @supa), off until
 * Seyi picks a look. On, a projects page leads with how many projects there
 * are and where, each Board column says its count in its own tint, and a card
 * shows its rank (`priority: 3`, 1 = top), its percent (`percent: 80`) and
 * its owner's face and name. Only the `/e2e-fixture?screen=projects&redesign=1`
 * mock turns it on today; a feature flag replaces this switch in the build PR.
 */

export const projectsLook = { redesign: false };

export function setProjectsRedesign(on: boolean): void {
  projectsLook.redesign = on;
}
