/**
 * `manage area` (`set_area`): an area's settings (its owner and delegate among them), its metric and its bots, changed in one call
 * (Dev2, 2026-11-25: "someone should be able to make updates to the areas, the area settings, assign metrics, update
 * bot configs easily through tex or through the mcp"). Everything here is front matter the app's area panel writes
 * too (`packages/areas/rules/seat.js`), so the two never disagree:
 *
 *   - the area's `about.md`: owner, delegate, modes, approvals and its one metric (`metrics: [<name> · target <x>]`,
 *     with any older `metric:` and `target:` lines taken away, since they would win over it);
 *   - a bot's card, `bots/<bot>/about.md` beside the Areas folder (or in it, where bots lived first, or its older `people/<bot>.md`, changed where it is): its `bot`,
 *     `belongs_to`, `reach`, `avatar`, `avatar-dark`, `character` and `works_in`, the areas its person lets it work in with each one's cap on its
 *     week (`docs/decisions/app-and-console/area-routines.md`);
 *   - the areas' own `about.md` `agents:` list, for a bot named for the first time.
 *
 * A webhook is the one thing that is not a note: it goes sealed to the control plane (`/gateway/bots/hook`,
 * `apps/convex/functions/botHooks.ts`), and the answer names only its host and its header's last four characters.
 * Every note is read and written at this connection's own clearance, with the version it read, so a concurrent edit
 * is caught and an area it cannot see answers like one that does not exist.
 *
 * This file is the tool alone. What an area keeps is written by `areaSettings.js` and what a bot keeps by `botSettings.js`,
 * neither knowing the other (`docs/decisions/app-and-console/areas-apart.md`).
 */

import { toolUnbindBot } from "./botUnbind.js";
import { toolBotLogins } from "./botLoginCount.js";
import { toolRunRoutine } from "./routineRunNow.js";
import { normalizePath } from "../../notes/paths.js";
import { factJobs } from "../../tree/facts.js";
import { toolError, toolText } from "../results.js";
import { appPart, appPartHere } from "../../apps/parts.js";
import { setBotCard, setBotHook } from "./botSettings.js";
import { change, textOf } from "./noteChange.js";
import { toolBindBot, toolSetupBot } from "./botBind.js";
import { helperRefusal, toolEndHelper, toolStartHelper } from "./botHelpers.js";
import { cutOverSeatOf, delegateRefusal, toolSetSeat } from "./personSeat.js";
import { toolBotRunDoor } from "../../botOrder/doors.js";

/** What Organization says about who acts for an area's owner, handed to Areas' half. */
const ORG = { delegateRefusal, cutOverSeatOf };

/** What only the Areas app sets. With no Areas here the call is refused rather than half done. */
const AREA_FIELDS = ["create", "owner", "delegate", "helper", "modes", "approvals", "metric", "pulse", "attach", "detach"];
const noAreas = (_at, args) => (AREA_FIELDS.some((name) => args[name] !== undefined) ? { refused: toolError("invalid: Areas is off here, so an area can't be set. An owner can turn it on under Settings → Apps.") } : {});

/**
 * @param {any} store the routed store; `store.botHooks(request)` reaches the control plane where it is bound.
 * @param {string} scope
 * @param {any} rules
 * @param {any} overrides
 * @param {Record<string, any>} args
 * @param {any} [session] the routed caller's session (`tools/session.js`), for `bot_run`.
 */
export async function toolSetArea(store, scope, rules, overrides, args, session) {
  // A bot binding its own login needs no area (`botBind.js`); with an area, the rest is done first.
  // A bot's whole setup in one call, from its own main chat (`botBind.js` `toolSetupBot`); it takes no area.
  // A bot's helper acts as its bot's grant, but never binds, sets a webhook or starts a helper (`botHelpers.js`).
  const refused = helperRefusal(store, args);
  if (refused) return refused;
  // A bot starting or ending a helper for deep work (`botHelpers.js`); it takes no area.
  // A bot's Run and Spend, its own person's (`botRunner/mcpAct.js`; its run order, `botOrder/doors.js`); it takes no area.
  if (args?.bot_run !== undefined) return await toolBotRunDoor(store, args.bot_run, session);
  if (args?.start_helper !== undefined) return await toolStartHelper(store, scope, rules, overrides, args.start_helper);
  if (args?.end_helper !== undefined) return await toolEndHelper(store, scope, rules, overrides, args.end_helper);
  // An area routine sent to its bot now, the area panel's Run now (`routineRunNow.js`); it takes no area.
  if (args?.run_routine !== undefined) return await toolRunRoutine(store, args.run_routine, session);
  // A connection stops being bots it bound itself as (`botUnbind.js`); it takes no area.
  if (args?.unbind_bot !== undefined) return await toolUnbindBot(store, args.unbind_bot);
  // How many bot logins the workspace holds, for an owner (`botLoginCount.js`); it takes no area.
  if (args?.bot_logins !== undefined) return await toolBotLogins(store, scope, args.bot_logins);
  if (args?.setup_bot !== undefined) return await toolSetupBot(store, scope, rules, overrides, args.setup_bot);
  if (args?.bind_bot !== undefined && (args.area === undefined || args.area === null || args.area === "")) return await toolBindBot(store, scope, rules, overrides, args.bind_bot);
  // A person's one delegate seat, on their person card, for every area they own (`personSeat.js`, SUPA-194).
  if (args?.seat !== undefined || args?.dead_letter !== undefined) return await toolSetSeat(store, scope, rules, overrides, args, change);
  // A webhook is the bot's, so saving or testing one alone needs no area (Dev, 2026-11-27: "connect, then setup_bot").
  const hookOnly = (args?.webhook !== undefined || args?.test_webhook !== undefined) && Object.keys(args).every((key) => ["webhook", "test_webhook", "context", "area"].includes(key));
  // So is what a bot looks like: its picture, or its character and colour.
  const faceOnly = args?.bot !== undefined && Object.keys(args).every((key) => ["bot", "context", "area"].includes(key)) && Object.keys(args.bot ?? {}).every((key) => ["name", "avatar", "avatar_dark", "character", "color"].includes(key));
  const named = normalizePath(String(args?.area ?? "").replace(/\/about\.md$/i, "").replace(/\/+$/, ""));
  const areaFree = hookOnly || faceOnly;
  const jobs = named || areaFree ? await factJobs(store) : null;
  const area = named || (areaFree ? (jobs?.jobs?.areas ?? "areas") : "");
  if (!area) return toolError('invalid: area is the area\'s folder. Pass it like "areas/finance".');
  const root = jobs?.jobs?.areas ?? area.split("/")[0];
  if (area !== root && !area.startsWith(`${root}/`)) return toolError(`invalid: ${area} is not under the areas folder (${root}/). Pass an area under ${root}/, as orient { area } lists them.`);
  const done = [];
  const problems = [];

  // Each owner's half in turn, the area's own settings first: a refusal stops there, with what came before it written.
  const at = { store, scope, rules, overrides, area, root, projectsRoot: jobs?.jobs?.projects ?? "projects" };
  // Setting up a bot alone asks nothing of Areas, so it reads no switch.
  const areas = AREA_FIELDS.some((name) => args[name] !== undefined) ? await appPartHere(store, "setAreaSettings") : null;
  for (const half of [
    () => (areas === null ? noAreas(at, args) : areas(at, args, ORG)),
    () => (args.bot === undefined ? {} : setBotCard(at, args)),
    () => (args.webhook === undefined && args.test_webhook === undefined ? {} : setBotHook(at, args)),
    () => (areas === null ? {} : appPart("setAreaWork")(at, args)),
  ]) {
    const said = await half();
    if (said.refused) return said.refused;
    done.push(...(said.done ?? []));
    problems.push(...(said.problems ?? []));
  }

  if (args.bind_bot !== undefined) {
    const bound = await toolBindBot(store, scope, rules, overrides, args.bind_bot);
    if (bound.isError) problems.push(textOf(bound));
    else done.push(textOf(bound).replace(/^- /, ""));
  }

  if (done.length === 0 && problems.length === 0) {
    return toolError("invalid: nothing to change; pass owner, delegate, modes, approvals, metric, bot, webhook, test_webhook, bind_bot, setup_bot, start_helper, end_helper, pulse, attach or detach");
  }
  return toolText([...done.map((line) => `- ${line}`), ...problems.map((line) => `- not done: ${line}`)].join("\n"));
}
