/**
 * Areas' half of `manage area` (`setArea.js`): an area's owner, delegate, modes, approvals and its one metric, the projects
 * attached to it and its pulse checks. All of it is front matter the app's area panel writes too
 * (`apps/mobile/features/console/files/folderPage/areas/seat.ts`).
 *
 * What Organization says about who may act for an area's owner is handed in (`org`), so an area is set with or without it
 * (`docs/decisions/app-and-console/areas-apart.md`).
 */

import areaBots from "../../../../../packages/shared/src/areaBots.cjs";
import botFolders from "../../../../../packages/shared/src/botFolders.cjs";
import { factProps } from "../../tree/facts.js";
import { isVisibleTextFile } from "../../orient/survey.js";
import { toolError } from "../results.js";
import { areaPulse } from "./areaPulse.js";
import { attachProjects } from "./attachProjects.js";
import { lookUpBot } from "./botCards.js";
import { change } from "./noteChange.js";

const { MODE_ORDER, knownModes } = areaBots;
const { botOwnerLine, botRef, cardName, cardOwner } = botFolders;

const MAX_RULES = 20;
const MAX_TEXT = 300;

/** Organization's answers with none here: no seat of its own to refuse for, and no chart. Passed by name, never assumed. */
export const WITHOUT_ORG = { delegateRefusal: () => null, cutOverSeatOf: async () => null };

/** Nothing more is done: `refused` is the answer. */
const refuse = (words) => ({ refused: toolError(words) });

/** The app's metric line: no commas inside, a thousands comma dropped (`metricLines.ts` `metricLine`). */
export function metricLine(name, target) {
  const plain = String(name ?? "").trim().replace(/,/g, "");
  const goal = String(target ?? "").trim().replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/,/g, "");
  return goal === "" ? plain : `${plain} · target ${goal}`;
}

const metricKey = (name) => String(name ?? "").trim().replace(/,/g, "").replace(/\s+/g, " ").toLowerCase();

/** The workspace's metrics, by name, from the data folder's `metrics/` notes this connection can see. */
async function metricNames(store, scope, rules, overrides) {
  if (typeof store?.treeEntries !== "function") return null;
  const entries = (await store.treeEntries().catch(() => [])).filter(
    ({ key }) => /(^|\/)metrics\/[^/]+\.md$/.test(key) && isVisibleTextFile(key, scope, rules, overrides),
  );
  const props = await factProps(store, entries.map(({ key }) => key));
  if (props === null) return null;
  const names = [];
  for (const [, fact] of props) {
    const name = typeof fact?.props?.properties?.metric === "string" ? fact.props.properties.metric.trim() : "";
    if (name !== "") names.push(name);
  }
  return names;
}

function oneLine(value, what) {
  // Blank is the field left empty, not a clear: a client that fills every field it is shown sends owner: "" and
  // delegate: "" beside the one change it means (Grok, 2026-11-25), and that unseated the area. null clears.
  if (value === undefined || (typeof value === "string" && value.trim() === "")) return { skip: true };
  if (value === null) return { value: null };
  if (typeof value !== "string" || /[\r\n]/.test(value) || value.trim().length > MAX_TEXT) return { error: `${what} is one line of text. Pass it on one line, then try again.` };
  return { value: value.trim() };
}

/**
 * The area's own settings, checked and written to its `about.md`: `{done}`, or `{refused}` with nothing written. `at` is
 * `{store, scope, rules, overrides, area, root}`; `org`, Organization's `{delegateRefusal, cutOverSeatOf}` (`personSeat.js`).
 */
export async function setAreaSettings({ store, scope, rules, overrides, area, root }, args, org) {
  const seat = [];
  // Helper is gone (the owner, 2026-11-25): an area has an owner and, when a person owns it, at most one delegate.
  if (args.helper !== undefined) return refuse("invalid: an area has no helper any more. Pass delegate: the one bot or Tex that acts for the area's person owner here, then try again.");
  const ownerLine = oneLine(args.owner, "owner");
  if (ownerLine.error) return refuse("invalid: owner is a person's @handle or a bot's name, on one line. Pass it that way, then try again.");
  if (!ownerLine.skip) seat.push(["owner", ownerLine.value]);
  // The old shape, { person, to }, set who answered for a person everywhere; a delegate is per area now.
  if (args.delegate !== undefined && args.delegate !== null && typeof args.delegate === "object") {
    return refuse(`invalid: delegate is the name of the one bot (or Tex) that acts for this area's owner here, like delegate: "Finance", or null for none. Pass it once per area, then try again.`);
  }
  const delegateLine = oneLine(args.delegate, "delegate");
  if (delegateLine.error) return refuse("invalid: delegate is a bot's name or Tex, on one line, or null. Pass it that way, then try again.");
  // People are @handles; a bot or Tex is a name. Either a person owns and has one delegate, or a bot owns outright.
  const isPerson = (word) => typeof word === "string" && word.trim().startsWith("@");
  const isBot = (word) => typeof word === "string" && word.trim() !== "" && !isPerson(word);
  const owner = !ownerLine.skip ? ownerLine.value : (await factProps(store, [`${area}/about.md`]))?.get(`${area}/about.md`)?.props?.properties?.owner;
  const seated = org.delegateRefusal(store, delegateLine.skip ? undefined : delegateLine.value, owner);
  if (seated) return { refused: seated };
  // After cutover the owner's mail assistant in the chart answers for every area they own (`organization/assistantSeat.js`).
  if (!delegateLine.skip && delegateLine.value && isPerson(owner)) {
    const assistant = await org.cutOverSeatOf(store, owner.trim());
    if (assistant !== null)
      return refuse(`refused: area delegate lines are retired for ${owner.trim()}: ${assistant.name}, their executive assistant, holds their mail power in the organization chart and answers for every area they own. Change it in the chart, or pass delegate: null to take an old line away.`);
  }
  if (!delegateLine.skip) {
    const to = delegateLine.value;
    if (isPerson(to)) {
      return refuse(`refused: only a bot or Tex acts for an area's owner, never a person. Make ${to} the owner (owner: "${to}"), or pass a bot's name or Tex as delegate, then try again.`);
    }
    if (to !== null && isBot(owner)) {
      return refuse(`refused: ${owner} owns ${area} outright, so nobody acts for it. Make a person the owner with ${to} acting for them (owner: "@handle", delegate: "${to}"), or leave out delegate, then try again.`);
    }
    if (to !== null && !isPerson(owner)) return refuse(`refused: ${area} has no owner, so nobody to act for. Pass owner: "@handle" too, then try again.`);
    seat.push(["delegate", to]);
  }
  // A bot taking the area holds it outright: any delegate goes, as the panel does. The old helper line goes with any change to who acts.
  if (!ownerLine.skip && isBot(owner) && delegateLine.skip) seat.push(["delegate", null]);
  if (seat.some(([key]) => key === "delegate")) seat.push(["helper", null]);
  if (args.modes !== undefined) {
    const asked = Array.isArray(args.modes) ? args.modes : [];
    const modes = knownModes(asked);
    if (modes.length !== asked.length) return refuse(`invalid: modes are ${MODE_ORDER.join(", ")}. Pick from those, then try again.`);
    seat.push(["modes", modes.length === 0 ? null : modes]);
  }
  if (args.approvals !== undefined) {
    const rules_ = Array.isArray(args.approvals) ? args.approvals.map((rule) => String(rule ?? "").trim()).filter((rule) => rule !== "") : null;
    if (rules_ === null || rules_.length > MAX_RULES || rules_.some((rule) => rule.length > MAX_TEXT || /[\r\n]/.test(rule))) {
      return refuse(`invalid: approvals is a list of up to ${MAX_RULES} one-line rules. Pass them as a list, one rule each.`);
    }
    seat.push(["approvals", rules_.length === 0 ? null : rules_]);
  }
  if (args.metric !== undefined) {
    // One metric per area (Dev2: a second number is a sub-area).
    if (args.metric === null || args.metric?.name === null || args.metric?.name === "") {
      seat.push(["metrics", null], ["metric", null], ["target", null]);
    } else {
        const name = typeof args.metric?.name === "string" ? args.metric.name.trim() : "";
        if (name === "") return refuse("invalid: metric is { name, target? }. Pass the name of a metric in the data folder's metrics/.");
        const known = await metricNames(store, scope, rules, overrides);
        const match = known?.find((existing) => metricKey(existing) === metricKey(name));
        if (known !== null && match === undefined) {
          return refuse(
            known.length === 0
              ? `no metric named "${name}": this workspace has no metrics yet; write one in the data folder's metrics/ first`
              : `no metric named "${name}"; the metrics here are: ${known.join(", ")}`,
          );
        }
        seat.push(["metrics", [metricLine(match ?? name, args.metric.target)]], ["metric", null], ["target", null]);
    }
  }
  // A bot named as owner or delegate is the speaker's own bot of that name first, and the line says whose it is when
  // another owner's bot shares the name: `owner: Muse (@shyoh)` (`botFolders.cjs`; Dev2, 2026-11-28).
  for (const entry of seat) {
    const [key, value] = entry;
    if ((key !== "owner" && key !== "delegate") || !isBot(value) || value.toLowerCase() === "tex") continue;
    const found = await lookUpBot(store, value, { visible: (path) => isVisibleTextFile(path, scope, rules, overrides) });
    if (found.ambiguous) {
      const labels = found.ambiguous.map((card) => botRef(cardName(card), cardOwner(card)));
      return refuse(`refused: ${labels.join(" and ")} are both called ${value}. Pass ${key}: "${labels[0]}" (the bot and whose it is), then try again.`);
    }
    if (found.card === null) continue;
    entry[1] = botOwnerLine(found.cards, found.card);
  }
  if (seat.length > 0) {
    const wrote = await change(store, scope, rules, overrides, `${area}/about.md`, seat, { create: area !== root && args.create === true });
    if (wrote.error) return refuse(wrote.error);
    return { done: [wrote.unchanged ? `${area}: already so` : `${area}: set ${seat.map(([key]) => key).filter((key) => key !== "metric" && key !== "target" && key !== "helper").join(", ")}`] };
  }
  return { done: [] };
}

/** The projects that serve the area, then its pulse checks: `{done, problems}`, or `{refused}`. */
export async function setAreaWork({ store, scope, rules, overrides, area, projectsRoot }, args) {
  // Which projects serve this area: one `area:` line in each project's front note.
  const projects = await attachProjects(
    {
      store,
      scope,
      rules,
      overrides,
      area,
      projectsRoot,
      change: (path, changes, options) => change(store, scope, rules, overrides, path, changes, options),
    },
    args,
  );
  if (projects.error) return refuse(projects.error);
  const done = [...projects.done];
  const problems = [...projects.problems];

  // Pulse checks: the area's routines written from the templates, or paused (`areaPulse.js`).
  if (args.pulse !== undefined) {
    const pulsed = await areaPulse(
      {
        store,
        scope,
        rules,
        overrides,
        area,
        modes: args.modes === undefined ? undefined : knownModes(Array.isArray(args.modes) ? args.modes : []),
        change: (path, changes, options) => change(store, scope, rules, overrides, path, changes, options),
      },
      args.pulse,
    );
    if (pulsed.refused) return { refused: pulsed.refused };
    done.push(...pulsed.done);
    problems.push(...pulsed.problems);
  }
  return { done, problems };
}
