/**
 * `orient { area }` and `orient { for }`: orienting a bot in one area, or in
 * every area a person holds (the owner, 2026-11-25: when a bot orients "it
 * should sort of orient specifically in that area, no longer just orient as a
 * general purpose bot just connected to context").
 *
 * An area is a folder whose `about.md` front matter is its seat (`owner`,
 * `delegate`, `modes`, `metrics`, `approvals`; `helper` is the delegate's old
 * name, still read;
 * `docs/decisions/app-and-console/areas-as-seats.md`). The answer is read
 * from the tree's entries and facts at this connection's clearance, like the
 * overview: a folder it cannot see answers exactly as one that does not exist.
 * What a mode asks of its holder is said in the words the app's Copy prompt
 * uses (`packages/shared/src/areaBots.cjs`).
 */

import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import areaRoutines from "../../../../packages/shared/src/areaRoutines.cjs";
import { normalizePath } from "../notes/paths.js";
import { factJobs, factProps } from "../tree/facts.js";
import { toolError, toolText } from "../tools/results.js";
import { relativeAge } from "./render.js";
import { isVisibleTextFile } from "./survey.js";
import { areaMailSummaries, areaThreadsSection, filedLines } from "./mailThreads.js";
import { areaWorkSections, botOfSeat, botsState, capsFor, holderWorkLines, otherBotsSection } from "./areaWork.js";
import { areaContextSections } from "./areaContext.js";
import { attachedProjects, projectLines } from "./areaProjects.js";
import { actingWords, assistantsOf, assists, personCards } from "./assistants.js";
import { authorityPreview } from "./authorityPreview.js";
import { botMailRulesText } from "./botMailRules.js";
import { texSeatLine } from "./texSeat.js";
import { seatNames } from "../tools/notes/personSeat.js";
import { botsNamed, orgGuideSection } from "./orgGuide.js";
import { POLICIES_ROOTS } from "../organization/policyPaths.js";
import { folderEntries, objectLists } from "../tree/level.js";

const { botsHome } = areaRoutines;

/** Orient's area seats and a bot's check-in list only the folders they read (`visibleEntries`); `off` is the rollback. */
export const ORIENT_NARROW_LISTING_FLAG = "mcp.orient-narrow-listing";

const { MODE_MEANINGS, knownModes, modeLines } = areaBots;

/** Notes of an area listed by name, newest first; the rest are counted. */
const AREA_NOTES_SHOWN = 25;
/** Areas an `orient for` answer lists in full. */
const HOLDER_AREAS_SHOWN = 40;
/** The folder in an area that holds its mail, one note per sender. */
export const AREA_MAIL_FOLDER = "mail";

const SEAT_KEYS = ["owner", "delegate", "helper", "modes", "metrics", "metric", "approvals"];

function text(value) {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return String(value[0] ?? "").trim();
  return "";
}

function list(value) {
  const raw = Array.isArray(value) ? value : typeof value === "string" && value.trim() !== "" ? [value] : [];
  return raw.map((item) => String(item).trim()).filter((item) => item !== "");
}

/** `pipeline-watch` → "Pipeline watch". */
function titleOf(folder) {
  const name = folder.slice(folder.lastIndexOf("/") + 1);
  const words = name.replace(/^\d+[-_ ]+/, "").replace(/[-_]+/g, " ").trim();
  return words === "" ? name : words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The seat an `about.md` front matter says. `seats` (`personSeat.js` `seatNames`) is each person owner's delegate
 * seat, which wins over the area's own delegate line while the seat is on (SUPA-194).
 */
function seatOf(properties, seats = null, assistants = null) {
  const props = properties ?? {};
  const metricLine = text(props.metric);
  const metrics = metricLine !== "" ? [text(props.target) ? `${metricLine} · target ${text(props.target)}` : metricLine] : list(props.metrics);
  const owner = text(props.owner);
  const seated = isPerson(owner) ? seats?.get(owner.toLowerCase()) || null : null;
  const delegate = isPerson(owner) ? seated || text(props.delegate) || text(props.helper) || null : null;
  return {
    owner: owner || null,
    // The one bot (or Tex) acting for a person owner here (the owner, 2026-11-25); a bot-owned area has none.
    delegate,
    // Whether that bot is the owner's executive assistant, rather than another bot acting for them in this area only.
    assistant: seated !== null || assists(assistants, owner, delegate),
    modes: knownModes(Array.isArray(props.modes) ? props.modes : list(props.modes).flatMap((line) => line.split(","))),
    metric: metrics[0] ?? null,
    approvals: list(props.approvals),
  };
}

/** People are @handles; a bot or Tex is a name. */
function isPerson(word) {
  return typeof word === "string" && word.trim().startsWith("@");
}

const same = (a, b) => String(a ?? "").trim().replace(/^@+/, "").toLowerCase() === String(b ?? "").trim().replace(/^@+/, "").toLowerCase();

/**
 * The entries this connection may see: the whole tree, or with `folders` only those folders' subtrees where the
 * listing can read them alone (`treeEntriesUnder`, flag `mcp.orient-narrow-listing`). A caller passes `folders` only
 * when it reads nothing outside them.
 */
export async function visibleEntries(store, scope, rules, overrides, folders = null) {
  if (typeof store?.treeEntries !== "function") return null;
  try {
    const narrow = Array.isArray(folders) && typeof store.treeEntriesUnder === "function";
    const entries = narrow ? await store.treeEntriesUnder(folders) : await store.treeEntries();
    return entries.filter(({ key }) => isVisibleTextFile(key, scope, rules, overrides));
  } catch {
    return null;
  }
}

/**
 * The policy notes this reader sees, for a check-in to name one changed since: each folder is its own small ask of the
 * workspace's object, with no flag, because `orient` over MCP is handed no session flags and so never has
 * `treeEntriesUnder` there. Null where only the whole tree could answer, which a check-in never reads.
 */
export function policyReader(store, scope, rules, overrides) {
  if (objectLists(store)) {
    return async () => (await Promise.all(POLICIES_ROOTS.map((root) => folderEntries(store, root)))).flat().filter(({ key }) => isVisibleTextFile(key, scope, rules, overrides));
  }
  return typeof store?.treeEntriesUnder === "function" ? () => visibleEntries(store, scope, rules, overrides, POLICIES_ROOTS) : null;
}

/**
 * The entries the seats are read from: each area's `about.md` and the person cards (`<areas>/people/<handle>.md`).
 * Where the workspace's object lists (`tree/level.js`), it is asked for those alone, in one call: the `about.md` notes and the
 * folder's first two levels, where the cards are. The areas folder whole is every mail, routine and task file beside them
 * (@supa, 2026-12-24: a thousand keys judged on every orient). Elsewhere, the folder's listing as before.
 */
async function seatEntries(store, scope, rules, overrides, areasRoot) {
  // Only under the narrow listing's flag (`treeEntriesUnder` is there), so its rollback rolls this back too.
  if (!objectLists(store) || typeof store.treeEntriesUnder !== "function") return await visibleEntries(store, scope, rules, overrides, [areasRoot]);
  try {
    return (await folderEntries(store, areasRoot, { only: "abouts", depth: 2 })).filter(({ key }) => isVisibleTextFile(key, scope, rules, overrides));
  } catch {
    return null;
  }
}

/** Each path's front matter, or an empty map where the facts cannot answer. */
async function propsOf(store, paths) {
  const facts = paths.length === 0 ? null : await factProps(store, paths);
  const out = new Map();
  for (const [path, fact] of facts ?? []) if (fact.props) out.set(path, fact.props);
  return out;
}

/** The seat lines of one area, as an agent reads them. */
function seatLines(seat, inheritedFrom) {
  const lines = [];
  lines.push(`- Owner: ${seat.owner ?? "nobody yet"}${inheritedFrom ? ` (held through ${inheritedFrom})` : ""}`);
  if (seat.delegate) lines.push(`- ${seat.assistant ? "Executive assistant" : "Acts for the owner"}: ${seat.delegate} (acts for ${seat.owner} here, asking ${seat.owner} before anything the approval rules name)`);
  lines.push(`- Modes: ${seat.modes.length ? seat.modes.join(", ") : "none set"}`);
  lines.push(`- Metric: ${seat.metric ?? "none set"}`);
  if (seat.approvals.length) {
    lines.push("- Needs the owner's approval first:");
    for (const rule of seat.approvals) lines.push(`  - ${rule}`);
  }
  return lines;
}

/** Every folder above one, nearest first. */
function foldersAbove(folder) {
  const out = [];
  for (let at = folder; at.includes("/"); out.push(at)) at = at.slice(0, at.lastIndexOf("/"));
  return out;
}

/**
 * What `orient { area }` reads from the tree. Where the workspace's object lists, that is the area's own folder, the areas
 * folder's `about.md` notes and first three levels (the seats above, the person cards, a Scorecard's sheet) and the
 * metric notes, and for a folder above those its own notes (its owner may be inherited), never the whole tree. Elsewhere, and while the authority preview needs the policies, the whole listing.
 */
async function areaEntries(store, scope, rules, overrides, area, jobs) {
  const { areas, projects, data } = jobs?.jobs ?? {};
  if (!areas || !projects || !objectLists(store) || typeof store.treeEntriesUnder !== "function" || store.env?.CONTEXT_AUTHORITY_PREVIEW === "on") {
    return await visibleEntries(store, scope, rules, overrides);
  }
  try {
    const above = foldersAbove(area).filter((folder) => folder !== areas && !folder.startsWith(`${areas}/`));
    const lists = await Promise.all([
      folderEntries(store, area),
      folderEntries(store, areas, { only: "abouts", depth: 3 }),
      ...above.map((folder) => folderEntries(store, folder, { depth: 1 })),
      ...(data ? [folderEntries(store, `${data}/metrics`)] : []),
    ]);
    const byKey = new Map(lists.flat().map((entry) => [entry.key, entry]));
    return [...byKey.values()].filter(({ key }) => isVisibleTextFile(key, scope, rules, overrides));
  } catch {
    return null;
  }
}

/**
 * `orient { area }`: one area's seat, what its modes ask, its notes and
 * sub-areas, its mail and attached projects, and where to write.
 */
export async function areaAnswer(store, scope, rules, overrides, rawArea, { all = false } = {}) {
  const area = normalizePath(String(rawArea ?? "").replace(/\/+$/, ""));
  if (!area) return toolError('invalid: area must be an area\'s folder path, e.g. "areas/finance"');
  const jobs = await factJobs(store);
  const entries = await areaEntries(store, scope, rules, overrides, area, jobs);
  if (entries === null) return toolError("This workspace's map cannot be read just now; try again shortly.");
  const under = entries.filter(({ key }) => key.startsWith(`${area}/`));
  // Nothing visible under it: the same answer whether it is missing or private, so this is no oracle.
  if (under.length === 0) return toolError(`No area at ${area}/ that this connection can see. orient with no area shows the map.`);

  // The seat, and the owner inherited from the nearest area above that names one.
  const above = foldersAbove(area).map((folder) => `${folder}/about.md`);
  const visibleAbove = above.filter((path) => entries.some(({ key }) => key === path));
  const areasRoot = jobs?.jobs?.areas ?? area.split("/")[0];
  const props = await propsOf(store, [`${area}/about.md`, ...visibleAbove, ...personCards(entries, areasRoot)]);
  const assistants = assistantsOf(props, areasRoot);
  const seat = seatOf(props.get(`${area}/about.md`)?.properties, await seatNames(store, [text(props.get(`${area}/about.md`)?.properties?.owner)]), assistants);
  let inheritedFrom = null;
  if (seat.owner === null) {
    for (const path of visibleAbove) {
      const owner = text(props.get(path)?.properties?.owner);
      if (owner !== "") {
        seat.owner = owner;
        inheritedFrom = path.slice(0, -"/about.md".length);
        break;
      }
    }
  }
  const lede = props.get(`${area}/about.md`)?.lede;

  const mailPrefix = `${area}/${AREA_MAIL_FOLDER}/`;
  const routinesPrefix = `${area}/routines/`;
  const newestFirst = (a, b) => (b.uploaded?.getTime?.() ?? 0) - (a.uploaded?.getTime?.() ?? 0);
  const mail = under.filter(({ key }) => key.startsWith(mailPrefix) && !key.slice(mailPrefix.length).includes("/")).sort(newestFirst);
  const notes = under
    // A sub-area's seat is its own (orient it by its own area); its other notes are this area's too. Its routines
    // have their own section.
    .filter(({ key }) => !key.startsWith(mailPrefix) && !key.startsWith(routinesPrefix) && !key.endsWith("/about.md"))
    .sort(newestFirst);
  const subAreas = [...new Set(under.map(({ key }) => key.slice(area.length + 1)).filter((rest) => rest.includes("/")).map((rest) => rest.slice(0, rest.indexOf("/"))))]
    .filter((name) => name !== AREA_MAIL_FOLDER && name !== "routines")
    .sort();
  const projectsRoot = jobs?.jobs?.projects ?? (entries.some(({ key }) => key.startsWith("projects/")) ? "projects" : null);
  const projects = await attachedProjects(store, { projectsRoot, area, sees: (path) => isVisibleTextFile(path, scope, rules, overrides), listed: () => visibleEntries(store, scope, rules, overrides, [projectsRoot]) });
  if (projects === null) return toolError("This workspace's map cannot be read just now; try again shortly.");

  const now = Date.now();
  const parts = [`# Area: ${titleOf(area)} (\`${area}/\`)`];
  if (lede) parts.push(lede);
  parts.push(`## The seat\n${seatLines(seat, inheritedFrom).join("\n")}`);
  const preview = await authorityPreview(store, entries, area, areasRoot);
  if (preview) parts.push(preview);
  // "leave it to @seyi": only a person is named; the reader may be the bot that owns it.
  const modes = modeLines(seat.modes, seat.owner?.startsWith("@") ? seat.owner : "");
  if (modes.length) parts.push(`## What the modes here ask\n${modes.join("\n")}`);
  const noteLines = notes.slice(0, AREA_NOTES_SHOWN).map(({ key, uploaded }) => `- ${key}${uploaded ? ` — ${relativeAge(uploaded, now)}` : ""}`);
  if (notes.length > AREA_NOTES_SHOWN) noteLines.push(`- (+${notes.length - AREA_NOTES_SHOWN} more: fetch "${area}/" lists them all)`);
  parts.push(`## Notes in this area\n${noteLines.length ? noteLines.join("\n") : "None yet."}`);
  // The metric worked out now, each sub-area's seat and metric, the area above and where heavy lifting goes.
  parts.push(
    ...(await areaContextSections(store, scope, rules, overrides, {
      entries,
      area,
      areasRoot,
      dataFolder: jobs?.jobs?.data ?? (entries.some(({ key }) => key.startsWith("data/metrics/")) ? "data" : null),
      properties: props.get(`${area}/about.md`)?.properties,
      owner: seat.owner,
      assistants,
      subAreas,
      now,
    })),
  );
  // The area's open threads, asks waiting longest first (`mailThreads.js`); where the object can't say, its notes.
  const threads = await areaThreadsSection(store, area, { all, now });
  if (threads !== null) parts.push(threads);
  parts.push(
    `## Mail\n` +
      (mail.length
        ? mail.map(({ key, uploaded }) => `- ${key}${uploaded ? ` — last change ${relativeAge(uploaded, now)}` : ""}`).join("\n")
        : "No mail yet.") +
      `\nAreas take no mail: ${mailPrefix} holds only old threads until they move (manage mail_archive { areas: true }). Answer an old thread where it is, in its thread, with write { action: "mail", path: "<note>", args: { text, reply_to: "<thread>" } }; write anything new to a position, a bot, a project or a group, never in ${mailPrefix}.\n${botMailRulesText()}`,
  );
  parts.push(...(await areaWorkSections(store, entries, area, areasRoot, props.get(`${area}/about.md`)?.properties, await botsState(store))));
  parts.push(
    `## Projects attached to this area\n` +
      projectLines(projects).join("\n") +
      (projectsRoot
        ? `\nA project lives in \`${projectsRoot}/\`; it is attached here by an \`area: ${area}\` line in its about.md. ` +
          `Attach or detach one with manage { action: "area", args: { area: "${area}", attach: "${projectsRoot}/<name>" } } (or detach).`
        : ""),
  );
  parts.push(
    "## Where to write\n" +
      `- Notes, goals and decisions you want to keep: \`${area}/\`.\n` +
      `- New projects: \`${projectsRoot ?? "projects"}/<name>/\`, with \`area: ${area}\` in its about.md unless it serves another area.\n` +
      `- The seat itself (owner, modes, metric, rules) is the front matter of \`${area}/about.md\`.\n` +
      `- Anything for another position or bot: mail to it in \`inbox/mail/direct\` (to: "role:<position>" or "<bot>"), a project's mail (to: "project:<id>") or a group in \`inbox/mail/groups\`; never an area's mail (areas take no mail), never your own app's messages or tasks.`,
  );
  return toolText(parts.join("\n\n"));
}

/**
 * `orient { for: "@seyi" }`: every area the person (or bot) owns or is the
 * executive assistant (or other acting bot) of, with its modes, metric and rules.
 */
export async function holderAnswer(store, scope, rules, overrides, rawHolder, { since = null } = {}) {
  const holder = String(rawHolder ?? "").trim();
  if (!holder || holder.length > 80) return toolError('invalid: for must be the person or bot an area names as its owner, e.g. "@seyi"');
  const jobs = await factJobs(store);
  const areasRoot = jobs?.jobs?.areas ?? "areas";
  // What this answer reads from the tree: area notes and older bot cards under the areas folder, bot cards, and the
  // policies (`orgGuide.js` `policiesOf`), so a narrow listing reads those folders, never the whole tree.
  const entries = await visibleEntries(store, scope, rules, overrides, [areasRoot, botsHome(areasRoot), ...POLICIES_ROOTS]);
  if (entries === null) return toolError("This workspace's map cannot be read just now; try again shortly.");
  // A bot's place in the published org chart and the house rules, read now (`orgGuide.js`); "" with no chart.
  const org = isPerson(holder)
    ? ""
    : await orgGuideSection(store, { bots: await botsNamed(store, holder), who: holder, entries, since, scope, sees: (path) => isVisibleTextFile(path, scope, rules, overrides) });
  const abouts = entries.map(({ key }) => key).filter((key) => key.startsWith(`${areasRoot}/`) && key.endsWith("/about.md"));
  const props = await propsOf(store, [...abouts, ...personCards(entries, areasRoot)]);
  const assistants = assistantsOf(props, areasRoot);
  const held = [];
  const seats = await seatNames(store, abouts.map((path) => text(props.get(path)?.properties?.owner)), props);
  // Which areas each bot holds, for "Other bots here".
  const byBot = new Map();
  for (const path of abouts.sort()) {
    const properties = props.get(path)?.properties;
    if (!properties || !SEAT_KEYS.some((key) => properties[key] !== undefined)) continue;
    const seat = seatOf(properties, seats, assistants);
    const area = path.slice(0, -"/about.md".length);
    const bot = botOfSeat(properties);
    if (bot !== null) byBot.set(bot.toLowerCase(), [...(byBot.get(bot.toLowerCase()) ?? []), area]);
    const role = same(seat.owner, holder) ? "owner" : same(seat.delegate, holder) ? "delegate" : null;
    if (role !== null) held.push({ area, seat, role });
  }
  const state = isPerson(holder) ? null : await botsState(store);
  const caps = isPerson(holder) ? null : await capsFor(store, areasRoot, holder);
  const parts = [`# Areas ${holder} holds`];
  if (held.length === 0) {
    parts.push(`No area this connection can see names ${holder} as its owner or as the bot acting for its owner. Those are the \`owner:\` and \`delegate:\` lines of its about.md in \`${areasRoot}/\`.`);
    if (org) parts.push(org);
    return toolText(parts.join("\n\n"));
  }
  // Its place in the organization first: what changed and the positions it holds outrank any one area.
  if (org) parts.push(org);
  // Each area's open asks and longest wait, from its mail threads (`mailThreads.js`): the org view.
  const mailByArea = await areaMailSummaries(store, held.slice(0, HOLDER_AREAS_SHOWN).map(({ area }) => area));
  for (const { area, seat, role } of held.slice(0, HOLDER_AREAS_SHOWN)) {
    const lines = [`## ${titleOf(area)} (\`${area}/\`) — ${role === "owner" ? "owner" : `${seat.assistant ? "executive assistant, " : ""}acting for ${seat.owner}`}`];
    if (mailByArea.has(area)) lines.push(`- ${mailByArea.get(area)}`);
    lines.push(`- Modes: ${seat.modes.length ? seat.modes.join(", ") : "none set"}`);
    lines.push(`- Metric: ${seat.metric ?? "none set"}`);
    if (seat.approvals.length) lines.push(`- Needs ${role === "owner" ? holder : seat.owner}'s approval first: ${seat.approvals.join(" / ")}`);
    lines.push(...holderWorkLines(area, state, caps?.get(area.toLowerCase()) ?? null));
    lines.push(`- In depth: orient { area: "${area}" }`);
    parts.push(lines.join("\n"));
  }
  if (held.length > HOLDER_AREAS_SHOWN) parts.push(`(+${held.length - HOLDER_AREAS_SHOWN} more areas)`);
  parts.push(`## What each mode asks\n${Object.entries(MODE_MEANINGS).map(([mode, meaning]) => `- ${mode}: ${meaning}`).join("\n")}`);
  if (!isPerson(holder)) parts.push(await otherBotsSection(store, entries, areasRoot, holder, byBot, state));
  return toolText(parts.join("\n\n"));
}

/** Areas the overview's "Who holds each area" lists; the rest are counted. */
const SEATS_SHOWN = 30;

/**
 * The overview's "Who holds each area" lines for the connected workspace: each
 * area whose about.md names an owner, with its delegate and its mail folder,
 * and the one rule for reaching it (the owner, 2026-11-25: agents should know
 * which connected agents can help, "like reporting a slow CI to the Devops
 * Area", and "always reach out to delegate first"). Only about.md notes this
 * connection can see are read, so an area it cannot see is never named. ""
 * when no area names an owner, or the map cannot be read.
 */
export async function areaSeatsSection(store, scope, rules, overrides) {
  try {
    const jobs = await factJobs(store);
    const areasRoot = jobs?.jobs?.areas ?? "areas";
    // Only the areas' own about.md notes and the person cards are read here, so a narrow listing reads the areas
    // folder alone, and the workspace's object only those notes of it (`seatEntries`).
    const entries = await seatEntries(store, scope, rules, overrides, areasRoot);
    if (entries === null) return "";
    const abouts = entries.map(({ key }) => key).filter((key) => key.startsWith(`${areasRoot}/`) && key.endsWith("/about.md")).sort();
    if (abouts.length === 0) return "";
    const props = await propsOf(store, [...abouts, ...personCards(entries, areasRoot)]);
    const assistants = assistantsOf(props, areasRoot);
    const seats = [];
    const personSeats = await seatNames(store, abouts.map((path) => text(props.get(path)?.properties?.owner)), props);
    for (const path of abouts) {
      const seat = seatOf(props.get(path)?.properties, personSeats, assistants);
      if (seat.owner === null) continue;
      const area = path.slice(0, -"/about.md".length);
      const holders = `owner ${seat.owner}${seat.delegate ? `, ${actingWords(seat.assistant, seat.delegate)} (ask ${seat.delegate} first)` : ""}`;
      seats.push(`- \`${area}/\` — ${holders} · mail \`${area}/${AREA_MAIL_FOLDER}/\``);
    }
    if (seats.length === 0) return "";
    const shown = seats.slice(0, SEATS_SHOWN);
    if (seats.length > SEATS_SHOWN) shown.push(`- (+${seats.length - SEATS_SHOWN} more: orient { for: "<holder>" } or orient { area } names each)`);
    return [
      "Who holds each area:",
      ...shown,
      "When you notice something another area is responsible for (a slow CI for a DevOps area, a cost spike for Finance), tell that area " +
        `in its mail rather than leaving it: in \`<area>/${AREA_MAIL_FOLDER}/<your name>.md\` (write it first if it is not there), ` +
        'send with write { action: "mail", path, args: { text, to, topic } }. The bot acting for its owner is alerted first; go to its owner only when no ' +
        "bot does, or for what its approvals name. Where a published org chart gives the area to a position, mail that position instead: " +
        'write { action: "mail", path: "inbox/mail/direct", args: { to: "role:<pos-N>", kind: "ask", text, topic } }. orient { area } says one area in full.',
    ].join("\n");
  } catch {
    return "";
  }
}

/** What the roster reads from the tree: the seats' notes and person cards (`seatEntries`), and each folder only as deep as a bot's card can be (`botCards.js`). */
async function rosterEntries(store, scope, rules, overrides, areasRoot) {
  if (!objectLists(store) || typeof store.treeEntriesUnder !== "function") return await visibleEntries(store, scope, rules, overrides, [areasRoot, botsHome(areasRoot)]);
  const seats = await seatEntries(store, scope, rules, overrides, areasRoot);
  if (seats === null) return null;
  try {
    const cards = (await folderEntries(store, botsHome(areasRoot), { depth: 3 })).filter(({ key }) => isVisibleTextFile(key, scope, rules, overrides));
    return [...new Map([...seats, ...cards].map((entry) => [entry.key, entry])).values()];
  } catch {
    return null;
  }
}

/**
 * `orient { about: "roster" }`: who holds each area and which bots work here, in one short answer, for an agent that
 * hands work on rather than reading a whole overview (Dev, 2026-11-27: Tex was "oblivious to the new bots, area
 * charter flow, and mailing flow" and asked to send work to a bot it had to search for). The same lines the overview
 * and `orient { for }` give, read the same way: only about.md notes and bot cards this connection can see.
 */
export async function rosterAnswer(store, scope, rules, overrides) {
  const jobs = await factJobs(store);
  const areasRoot = jobs?.jobs?.areas ?? "areas";
  const entries = await rosterEntries(store, scope, rules, overrides, areasRoot);
  if (entries === null) return toolError("This workspace's map cannot be read just now; try again shortly.");
  const abouts = entries.map(({ key }) => key).filter((key) => key.startsWith(`${areasRoot}/`) && key.endsWith("/about.md"));
  const props = abouts.length === 0 ? new Map() : await propsOf(store, abouts);
  const byBot = new Map();
  for (const path of abouts.sort()) {
    const bot = botOfSeat(props.get(path)?.properties);
    if (bot !== null) byBot.set(bot.toLowerCase(), [...(byBot.get(bot.toLowerCase()) ?? []), path.slice(0, -"/about.md".length)]);
  }
  const [tex, seats] = await Promise.all([texSeatLine(store, scope, rules, overrides), areaSeatsSection(store, scope, rules, overrides)]);
  const bots = await otherBotsSection(store, entries, areasRoot, null, byBot, await botsState(store));
  // The org view of the mail (draft 3 §3): every seated area's open asks, its longest wait and what moved today.
  const seated = abouts.filter((path) => seatOf(props.get(path)?.properties).owner !== null).map((path) => path.slice(0, -"/about.md".length));
  const mail = await areaMailSummaries(store, seated);
  const mailLines = seated.filter((area) => mail.has(area)).map((area) => `- \`${area}/\` — ${mail.get(area)}`);
  const org = mailLines.length ? `Mail by area, open asks and the longest wait:\n${mailLines.join("\n")}` : "";
  // Every bot's lines in agent mail and how many launch would refuse (draft 3 §5, the dry run).
  const filed = (await filedLines(store)).join("\n");
  // Tex first: its own turns keep only the start of this answer.
  return toolText([tex, seats || "No area here names an owner yet.", org, filed, bots].filter(Boolean).join("\n\n"));
}
