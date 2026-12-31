/**
 * Areas as seats: what an area's `about.md` says about who holds it. Pure — no React, no storage.
 *
 * An area is a folder in the Areas folder (by job, `inAreasNow`). Its seat is
 * a few top-level lines in its `about.md`, each one a property a list could
 * read, so a person, Tex or any agent edits them as text:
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
 * How to reach a holder is its card (`../cards.ts`). See
 * `docs/decisions/app-and-console/areas-as-seats.md`.
 */

import type { ListNote, PropertyValue } from "../../listBlock/model";
import { ABOUT_NOTE, baseName } from "../../paths";
import { legacyBotsFolder, peopleFolder } from "../cards";
import { metricLine, metricsOf } from "../../data/metricLines";
import { AREA_KEY, CONTRIBUTIONS, MODES, type AreaNode, type Contribution, type Mode, type Seat, type SeatEdit } from "../areaSeat";
import { entriesIn, type ItemEntry } from "../model";
import { inside, list, text, type Change } from "../noteLines";

/**
 * The lines that make a deeper folder an area.
 * `helper` is the old name of `delegate`, still read (the owner, 2026-11-25: one delegate per area, no helpers).
 */
export const SEAT_KEYS = ["owner", "delegate", "helper", "modes", "metrics", "metric", "approvals"] as const;

/** The contribution a `contributes:` line names, in any case; null for anything else. */
export function contributionOf(value: PropertyValue | undefined): Contribution | null {
  const said = typeof value === "string" ? value.trim().toLowerCase().replace(/\s+/g, " ") : "";
  return CONTRIBUTIONS.find((c) => c.word === said)?.word ?? null;
}

function aboutOf(folder: string, notes: readonly ListNote[]): ListNote | null {
  const path = `${inside(folder)}${ABOUT_NOTE}`;
  return notes.find((note) => note.path === path) ?? null;
}

/** Whether `folder` is an area of the Areas folder `root` (see the header). */
export function isArea(folder: string, root: string, notes: readonly ListNote[]): boolean {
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
  if (about !== null && SEAT_KEYS.some((key) => about.properties[key] !== undefined)) return true;
  return !folder.slice(inside(root).length).includes("/");
}

function modesOf(value: PropertyValue | undefined): Mode[] {
  const said = new Set(list(value, true).map((word) => word.toLowerCase()));
  return MODES.filter((mode) => said.has(mode.toLowerCase()));
}

/** The seat `folder` holds, its owner inherited from the nearest area above that names one, below `root`. */
export function seatOf(folder: string, root: string, notes: readonly ListNote[]): Seat {
  const about = aboutOf(folder, notes);
  const props = about?.properties ?? {};
  const ownOwner = text(props.owner) || null;
  let owner = ownOwner;
  let ownerFrom: string | null = null;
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
    name: baseName(folder),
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

function parentOf(path: string): string | null {
  const at = path.lastIndexOf("/");
  return at === -1 ? null : path.slice(0, at);
}

/**
 * `folder` and everything under it that the notes reach, as the List and the
 * Chart draw it. `root` is the Areas folder. The `people/` cards and each
 * `about.md` are not rows.
 */
export function areaTree(folder: string, root: string, notes: readonly ListNote[]): AreaNode {
  const areas: AreaNode[] = [];
  const files: ItemEntry[] = [];
  for (const entry of entriesIn(folder, notes)) {
    if (entry.kind === "folder" && isArea(entry.path, root, notes)) areas.push(areaTree(entry.path, root, notes));
    else if (entry.kind === "file" && entry.name === ABOUT_NOTE) continue;
    else if (entry.kind === "folder" && (entry.path === peopleFolder(root) || entry.path === legacyBotsFolder(root))) continue;
    // An area's mail folder is its Mail, shown on its own (`areaMail.ts`), never a plain folder or a sub-area.
    else if (entry.kind === "folder" && entry.path === `${inside(folder)}mail` && folder !== root) continue;
    // Its routines folder is its Routines (`areaRoutines.ts`), the same way.
    else if (entry.kind === "folder" && entry.path === `${inside(folder)}routines` && folder !== root) continue;
    else files.push(entry);
  }
  areas.sort((a, b) => a.seat.name.localeCompare(b.seat.name));
  return { seat: seatOf(folder, root, notes), areas, files };
}

/**
 * A seat's dot: an empty ring with no owner, amber when its first metric
 * misses its target, else quiet. ("No manager loop", amber for modes without
 * Manager, was removed by the owner on 2026-11-24: modes are labels, never rules.)
 */
export type Health = "ring" | "warn" | "neutral";
export function healthOf(seat: Seat, missed = false): Health {
  if (seat.owner === null) return "ring";
  return missed ? "warn" : "neutral";
}

export type FileKind = "note" | "page" | "sheet" | "folder" | "file";

/** What a row in an area is: a plain folder, a page, a CSV sheet, a note, or another file. */
export function fileKind(entry: ItemEntry): FileKind {
  if (entry.kind === "folder") return "folder";
  const name = entry.name.toLowerCase();
  if (name.endsWith(".page.md")) return "page";
  if (name.endsWith(".csv")) return "sheet";
  if (name.endsWith(".md")) return "note";
  return "file";
}

const KIND_WORDS: Readonly<Record<FileKind, readonly [string, string]>> = {
  sheet: ["sheet", "sheets"],
  note: ["note", "notes"],
  folder: ["folder", "folders"],
  page: ["page", "pages"],
  file: ["file", "files"],
};

/** "2 sheets · 1 note · 1 folder": an area's files counted by kind, in the order they first appear. */
export function kindCounts(files: readonly ItemEntry[]): string {
  const counts = new Map<FileKind, number>();
  for (const entry of files) counts.set(fileKind(entry), (counts.get(fileKind(entry)) ?? 0) + 1);
  return [...counts].map(([kind, n]) => `${n} ${KIND_WORDS[kind][n === 1 ? 0 : 1]}`).join(" · ");
}

/** "38 notes": how many notes a plain folder holds, at any depth. */
export function notesUnder(folder: string, notes: readonly ListNote[]): number {
  const prefix = `${folder}/`;
  return notes.filter((note) => note.path.startsWith(prefix)).length;
}

/** The lines of `about.md` a seat edit writes; an empty one is removed rather than left blank. */
export function seatChanges(edit: SeatEdit): Change[] {
  const lines = (values: readonly string[]) => {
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
    ...(edit.contributes === undefined ? [] : [["contributes", edit.contributes] as const]),
  ];
}

/** The `people/about.md` and `bots/about.md` lines that keep the cards' folders out of the areas. */
export const PEOPLE_ABOUT: readonly Change[] = [[AREA_KEY, "false"]];
