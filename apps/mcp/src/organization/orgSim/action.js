/**
 * `project_authority { action: "simulate" }`: the organization simulator (`engine.js`) run on this workspace's own
 * organization. Positions come from its position notes (`organizationFiles`), links and deciding people from its
 * org chart, each area's routine policy from `organization/policies/<area>/routine_change.md` (`loadDecisionPolicy`, the
 * reader's own access), and each bot seat's answer times from the bots' scorecards, which count its mail and
 * check-ins. The rest is `CALIBRATED_DEFAULTS`, measured from Supa's own ledger, unless the call says otherwise.
 *
 * Read-only: nothing is stored, sent or decided. `fork` runs the same asks again with one change, side by side.
 */
import { loadDecisionPolicy } from "../../approvals/decisionPolicy.js";
import { CALIBRATED_DEFAULTS, calibrateFromScorecards, demand } from "./calibrate.js";
import { forkDay } from "./backtest.js";
import { HOUR, simulate } from "./engine.js";

/** Events one answer carries at most; a long span keeps its first ones. */
export const EVENTS_CAP = 2000;
const DECISION = "routine_change";

/** Each top-level area a position owns, with its policy Markdown where the reader may read one. */
async function policiesFor({ client, reader }, positions) {
  const areas = [...new Set(positions.flatMap((p) => p.areas).filter((a) => /^[a-z][a-z0-9_-]*$/.test(a)))];
  const found = await Promise.all(areas.map(async (area) => {
    try {
      return [area, (await loadDecisionPolicy({ client, reader, area, decision: DECISION })).policyMarkdown];
    } catch {
      return [area, null];
    }
  }));
  return { areas, policies: Object.fromEntries(found.filter(([, markdown]) => markdown !== null)) };
}

async function calibrationFor({ client, reader }) {
  if (typeof client?.botsState !== "function") return {};
  try {
    const answer = await client.botsState({ ...reader, scorecards: true });
    return answer?.served === true ? calibrateFromScorecards(answer.scorecards) : {};
  } catch {
    return {};
  }
}

const trim = (result) => ({ ...result, events: result.events.slice(0, EVENTS_CAP), eventsCut: result.events.length > EVENTS_CAP });

/** Build the input and run it. `chart` is `grantsForFiles`'s chart; `files` is `organizationFiles`'s answer. */
export async function simulateOrganization(ctx, { chart, files }) {
  const { args, now } = ctx;
  const positions = files.positions.map(({ id, parent, actor, kind, areas }) => ({ id, parent, actor: actor ?? null, kind, areas: [...areas] }));
  if (!positions.length) return { simulated: false, reason: "This workspace has no position notes in organization/positions/." };
  const { areas, policies } = await policiesFor(ctx, positions);
  if (!areas.length) return { simulated: false, reason: "No position owns an area yet (an area's about.md names it with position:)." };
  const calibration = await calibrationFor(ctx);
  const hours = args.hours ?? 24;
  const seed = args.seed ?? 7;
  // The simulated span starts at the next midnight in the people's zone, so a day reads as a day.
  const zone = CALIBRATED_DEFAULTS.zoneOffsetHours * HOUR;
  const start = Math.ceil((now + zone) / (24 * HOUR)) * 24 * HOUR - zone;
  const weights = Object.fromEntries((Object.keys(policies).length ? Object.keys(policies) : areas).map((a) => [a, 1]));
  const asks = demand({ seed, start, hours, perDay: args.perDay ?? CALIBRATED_DEFAULTS.perDay, areas: weights, zoneOffsetHours: CALIBRATED_DEFAULTS.zoneOffsetHours });
  const { perDay, ...options } = CALIBRATED_DEFAULTS;
  const input = {
    positions,
    links: chart.record.links ?? [],
    authorizedHumans: Object.keys(chart.record.authorizedHumans ?? {}).length ? chart.record.authorizedHumans : undefined,
    policies,
    calibration,
    asks,
    options: { ...options, seed, start, hours },
  };
  const about = { simulated: true, policies: Object.keys(policies), calibrated: Object.keys(calibration), defaults: CALIBRATED_DEFAULTS };
  try {
    if (args.fork) {
      const { base, fork, delta } = forkDay(input, args.fork);
      return { ...about, base: trim(base), fork: trim(fork), delta };
    }
    return { ...about, ...trim(simulate(input)) };
  } catch (error) {
    return { simulated: false, reason: `The organization could not be simulated: ${error.message}` };
  }
}
