/**
 * The positions of a workspace, asked of the app that keeps them (`apps/bindings/parts.js`), so nothing that decides or
 * delivers by a position imports that app (`docs/decisions/app-and-console/organization-apart.md`).
 *
 * No such app in this build means no positions, which is what a workspace without position notes has: every approval through
 * the chart is refused and nobody acts for anyone by it. That is the only reason for an empty answer given here, and it
 * says so (`absent`), so nothing is published or decided over a chart that is only out of reach. A chart
 * that could not be read is the app's to say, as `issues` or by throwing, and both hold every decision back.
 */
import { appPart } from "../apps/parts.js";

/** `{positions, issues, canCreate, linkIssues?}` as this reader sees them, and `absent: true` where no app keeps any. */
export async function positionsHere(ctx, part = appPart) {
  const read = part("organizationFiles");
  return read === null ? { positions: [], issues: [], canCreate: false, absent: true } : await read(ctx);
}

/** Where each bot position's card is, `{[actor]: path}`. */
export async function positionCardsHere(ctx, part = appPart) {
  const read = part("positionCards");
  return read === null ? {} : await read(ctx);
}

/** The organization simulator's answer. */
export async function simulateHere(ctx, input, part = appPart) {
  const run = part("simulateOrganization");
  return run === null ? { simulated: false, reason: "There is no org chart here to simulate." } : await run(ctx, input);
}
