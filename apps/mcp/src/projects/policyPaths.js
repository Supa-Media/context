/**
 * Where an organization's policies live: `organization/policies/<area>/<decision>.md`, beside the chart and the
 * positions they govern (Dev2, 2026-12-16: "this should be the new default for companies").
 *
 * The top-level `policies/` came first and is still read, so a workspace can move its notes when it likes. When both
 * hold the same policy, the one under `organization/` wins and the old one is ignored, as `positionPaths.js` does for
 * flat position notes.
 */
export const POLICIES_ROOT = "organization/policies";
export const LEGACY_POLICIES_ROOT = "policies";
/** New home first: the order every reader tries them in. */
export const POLICIES_ROOTS = Object.freeze([POLICIES_ROOT, LEGACY_POLICIES_ROOT]);

/** The paths a policy may be at, `rel` under each root (`company/mail.md`), new home first. */
export function policyPaths(rel) {
  return POLICIES_ROOTS.map((root) => `${root}/${rel}`);
}

/** The path below its root (`company/mail.md`) of a note under either root, or null. */
export function policyRelOf(path) {
  if (typeof path !== "string") return null;
  for (const root of POLICIES_ROOTS) if (path.startsWith(`${root}/`)) return path.slice(root.length + 1);
  return null;
}

/** `paths` (or items with a path) under either root, with an old one dropped where the new home holds the same policy. */
export function preferNewPolicies(items, pathOf = (each) => each) {
  const moved = new Set(items.map(pathOf).filter((path) => path?.startsWith(`${POLICIES_ROOT}/`)).map(policyRelOf));
  return items.filter((each) => {
    const path = pathOf(each);
    const rel = policyRelOf(path);
    if (rel === null) return false;
    return path.startsWith(`${POLICIES_ROOT}/`) || !moved.has(rel);
  });
}
