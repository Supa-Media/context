/**
 * Areas as seats: which folders are areas, and what each one's `about.md` says of who holds it, as the app draws them.
 * Pure: no React, no storage.
 *
 * An area is a folder in the Areas folder. Its seat is a few top-level lines in its `about.md`, each one a property a
 * list could read, so a person, Tex or any agent edits them as text:
 *
 *     owner: "@dev2"
 *     delegate: Claude Code
 *     modes: [Manager, Doer]
 *     metrics:
 *       - PR time to ship, target 2 days
 *     approvals:
 *       - Spending over $20 needs the owner's approval.
 *
 * Which folders are areas: every folder directly in the Areas folder (in PARA
 * each one is an area already), unless its `about.md` says `area: false`; and
 * any deeper folder whose `about.md` declares a seat (one of `SEAT_KEYS`, or
 * `area: true`). Anything else is a plain folder, listed under its area.
 *
 * The gateway answers bots from one `about.md` at a time and reads three cases differently (`gatewaySeat.js`).
 */

import areaLines from "../../shared/src/areaLines.cjs";
import areaRoutines from "../../shared/src/areaRoutines.cjs";
import noteEntries from "../../shared/src/noteEntries.cjs";

const { AREA_KEY, CONTRIBUTIONS, MODES, list, metricLine, metricsOf, text } = areaLines;
const { PEOPLE_FOLDER, legacyBotsFolder } = areaRoutines;
const { entriesIn } = noteEntries;

const ABOUT_NOTE = "about.md";

/**
 * The lines that make a deeper folder an area.
 * `helper` is the old name of `delegate`, still read (the owner, 2026-11-25: one delegate per area, no helpers).
 */
export const SEAT_KEYS = Object.freeze(["owner", "delegate", "helper", "modes", "metrics", "metric", "approvals"]);

const inside = (folder) => (folder === "" ? "" : `${folder}/`);
const peopleFolder = (root) => `${inside(root)}${PEOPLE_FOLDER}`;

/** The contribution a `contributes:` line names, in any case; null for anything else. */
export function contributionOf(value) {
  const said = typeof value === "string" ? value.trim().toLowerCase().replace(/\s+/g, " ") : "";
  return CONTRIBUTIONS.find((c) => c.word === said)?.word ?? null;
}

function aboutOf(folder, notes) {
  const path = `${inside(folder)}${ABOUT_NOTE}`;
  return notes.find((note) => note.path === path) ?? null;
}

/** Whether these `about.md` lines say anything of a seat. */
export const statesSeat = (properties) => SEAT_KEYS.some((key) => properties[key] !== undefined);

/** Whether `folder` is an area of the Areas folder `root` (see the header). */
export function isArea(folder, root, notes) {
  if (folder === root || !folder.startsWith(inside(root))) return false;
  // The cards' folders are never seats, whether or not their `about.md` has been written yet.
  if (folder === peopleFolder(root) || folder === legacyBotsFolder(root) || folder.startsWith(`${legacyBotsFolder(root)}/`)) return false;
  // The root area's own mail and routines folders (`areas/mail/`, where a bot holding the root answers, and
  // `areas/routines/`) belong to the root, never a seat of their own (Dev, 2026-11-27: a stray "Mail" card).
  if (folder === `${inside(root)}mail` || folder === `${inside(root)}routines`) return false;
  const about = aboutOf(folder, notes);
  const said = text(about?.properties[AREA_KEY]).toLowerCase();
  if (said === "false" || said === "no") return false;
  if (said === "true" || said === "yes") return true;
  if (about !== null && statesSeat(about.properties)) return true;
  return !folder.slice(inside(root).length).includes("/");
}

function modesOf(value) {
  const said = new Set(list(value, true).map((word) => word.toLowerCase()));
  return MODES.filter((mode) => said.has(mode.toLowerCase()));
}

/** The seat `folder` holds, its owner inherited from the nearest area above that names one, below `root`. */
export function seatOf(folder, root, notes) {
  const about = aboutOf(folder, notes);
  const props = about?.properties ?? {};
  const ownOwner = text(props.owner) || null;
  let owner = ownOwner;
  let ownerFrom = null;
  if (owner === null) {
    for (let at = parentOf(folder); at !== null && at.startsWith(inside(root)) && at !== root; at = parentOf(at)) {
      const found = text(aboutOf(at, notes)?.properties.owner);
      if (found !== "") {
        owner = found;
        ownerFrom = at;
        break;
      }
    }
  }
  return {
    folder,
    name: folder.slice(folder.lastIndexOf("/") + 1),
    about: { target: `${inside(folder)}${ABOUT_NOTE}`, creates: about === null },
    ownOwner,
    owner,
    ownerFrom,
    delegate: text(props.delegate) || text(props.helper) || null,
    modes: modesOf(props.modes),
    metrics: metricsOf(props),
    approvals: list(props.approvals),
    contributes: contributionOf(props.contributes),
  };
}

function parentOf(path) {
  const at = path.lastIndexOf("/");
  return at === -1 ? null : path.slice(0, at);
}

/**
 * `folder` and everything under it that the notes reach, as the List and the
 * Chart draw it. `root` is the Areas folder. The `people/` cards and each
 * `about.md` are not rows.
 */
export function areaTree(folder, root, notes) {
  const areas = [];
  const files = [];
  for (const entry of entriesIn(folder, notes)) {
    if (entry.kind === "folder" && isArea(entry.path, root, notes)) areas.push(areaTree(entry.path, root, notes));
    else if (entry.kind === "file" && entry.name === ABOUT_NOTE) continue;
    else if (entry.kind === "folder" && (entry.path === peopleFolder(root) || entry.path === legacyBotsFolder(root))) continue;
    // An area's mail folder is its Mail, shown on its own, never a plain folder or a sub-area.
    else if (entry.kind === "folder" && entry.path === `${inside(folder)}mail` && folder !== root) continue;
    // Its routines folder is its Routines, the same way.
    else if (entry.kind === "folder" && entry.path === `${inside(folder)}routines` && folder !== root) continue;
    else files.push(entry);
  }
  areas.sort((a, b) => a.seat.name.localeCompare(b.seat.name));
  return { seat: seatOf(folder, root, notes), areas, files };
}

/** The lines of `about.md` a seat edit writes; an empty one is removed rather than left blank. */
export function seatChanges(edit) {
  const lines = (values) => {
    const kept = values.map((value) => value.trim()).filter((value) => value !== "");
    return kept.length === 0 ? null : kept;
  };
  return [
    ["owner", edit.owner?.trim() || null],
    ["delegate", edit.delegate?.trim() || null],
    // The old name of the line, cleared so it never says something else.
    ["helper", null],
    ["modes", edit.modes.length === 0 ? null : MODES.filter((mode) => edit.modes.includes(mode))],
    ["metrics", lines(edit.metrics.filter((metric) => metric.name.trim() !== "").map(metricLine))],
    // The `metrics:` line now says the metric; a hand-written `metric:` and `target:` would win over it (`metricsOf`).
    ["metric", null],
    ["target", null],
    ["approvals", lines(edit.approvals)],
    ...(edit.contributes === undefined ? [] : [["contributes", edit.contributes]]),
  ];
}

/** The `people/about.md` and `bots/about.md` lines that keep the cards' folders out of the areas. */
export const PEOPLE_ABOUT = Object.freeze([[AREA_KEY, "false"]]);
