/**
 * The positions of a workspace, asked of the app that keeps them (`apps/bindings/parts.js`), so approvals don't import that
 * app (`docs/decisions/app-and-console/organization-apart.md`).
 *
 * No such app in this build, or one turned off in this workspace, means no positions, which is what a workspace without
 * position notes has: every approval through the chart is refused and nobody acts for anyone by it. Those are the only
 * reasons for an empty answer given here, and it says so (`absent`), so nothing is published or decided over a chart that
 * is only out of reach. A chart that could not be read is the app's to say, as `issues` or by throwing, and both hold every
 * decision back. A switch that can't be read is on, so the chart still decides.
 */
import { appPartHere } from "../apps/parts.js";

/** `{positions, issues, canCreate, linkIssues?}` as this reader sees them, and `absent: true` where no app keeps any. */
export async function positionsHere(ctx, part = appPartHere) {
  const read = await part(ctx.store, "organizationFiles");
  return read === null ? { positions: [], issues: [], canCreate: false, absent: true } : await read(ctx);
}

/** Where each bot position's card is, `{[actor]: path}`. */
export async function positionCardsHere(ctx, part = appPartHere) {
  const read = await part(ctx.store, "positionCards");
  return read === null ? {} : await read(ctx);
}

/** The organization simulator's answer. */
export async function simulateHere(ctx, input, part = appPartHere) {
  const run = await part(ctx.store, "simulateOrganization");
  return run === null ? { simulated: false, reason: "There is no org chart here to simulate." } : await run(ctx, input);
}
