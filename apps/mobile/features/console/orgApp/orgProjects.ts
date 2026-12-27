/**
 * Whose projects are whose, for the chart and the panel (Seyi, 2026-12-26: "can you add projects to the org chart as
 * well?"). Read from the project index's one answer (`FolderListSource.loadProjects`), never a note at a time. Pure.
 *
 * - A project is its `assignee:`'s. One being worked on with none is held by the first of its `builder:`, then its
 *   `owner:`, that the chart knows, as the gateway's check-in has it (`apps/mcp/src/workspaceStore/ownedProjects.js`).
 * - Finished ones, and ones put off (the backlog, parked, paused, the archive), are nobody's work now and are left out.
 * - Its state is the Projects page's own words (`cardStatus`), read from its lifecycle where the index carries it.
 */
import { botKey } from "../faces/botIdentity";
import type { StatusTone } from "../../design/components/StatusWords";
import type { ListNote, PropertyValue } from "../files/listBlock/model";
import { cardStatus } from "../files/folderPage/projects/cardStatus";
import { currentSteps, deriveProjectStatus, parseLifecycle } from "../files/folderPage/projects/lifecycle";
import { projectName } from "../files/folderPage/projects/projectFilters";
import { isProjectId } from "../files/folderPage/projects/projectIds";
import { assigneeOf, comparePriority, priorityOf, type Priority } from "../files/folderPage/taskProps";
import { folderStatuses, groupOfStatus } from "../files/folderPage/statuses";
import type { OrgHolder } from "./model";

export interface OrgProject {
  readonly path: string;
  readonly name: string;
  readonly priority: Priority | null;
  readonly started: boolean;
  readonly state: { readonly tone: StatusTone; readonly words: string };
}

/** Each holder's projects by holder id, most urgent first; a holder with none is not in it. */
export type OrgProjects = { readonly kind: "loading" } | { readonly kind: "failed" } | { readonly kind: "ready"; readonly of: ReadonlyMap<string, readonly OrgProject[]> };

export const NO_PROJECTS: OrgProjects = { kind: "loading" };

/** Put off on purpose, or over: nobody's work now (the gateway's own words, `projectSteps.js`). */
const RESTING = /^(done|complete|completed|shipped|live|archived|cancell?ed|paused|parked|deferred|on hold|backlog|idea)\b/i;
const PUT_AWAY = /(^|\/)(\d-)?(backlog|archive)\//i;
const { list: STATUSES } = folderStatuses("", []);

const said = (value: PropertyValue | undefined): string => (typeof value === "string" ? value : (value ?? []).join(", ")).trim();
/** Every name a `builder:` or `owner:` line holds, brackets included, as the gateway reads them. */
const namesIn = (value: PropertyValue | undefined): string[] =>
  said(value).replace(/[()[\]]/g, ",").split(/,|;|\/|\band\b|\bwith\b|\bco-owner\b|\bco-builder\b/i).map((each) => each.trim()).filter(Boolean);

/** One project as its holder has it, or null where it is nobody's work now. */
function openProject(note: ListNote): OrgProject | null {
  if (PUT_AWAY.test(note.path)) return null;
  const sheet = note.lifecycle?.own === true ? note.lifecycle.text : null;
  const steps = sheet === null ? [] : parseLifecycle(sheet);
  const status = deriveProjectStatus(steps, said(note.properties.status));
  if (RESTING.test(status) || RESTING.test(said(note.properties.status))) return null;
  const group = groupOfStatus(status, STATUSES);
  if (group === "done" || currentSteps(steps)[0]?.state === "parked") return null;
  const started = group !== "not-started" && status.toLowerCase() !== "not started";
  const state: OrgProject["state"] =
    steps.length > 0 ? cardStatus(steps, false) : /^(blocked|stalled)\b/i.test(status) ? { tone: "blocked", words: "Blocked" } : started ? { tone: "track", words: "On track" } : { tone: "quiet", words: "Not started" };
  return { path: note.path, name: projectName(note), priority: priorityOf(note.properties), started, state };
}

/** Each holder's open projects. `notes` null: the index would not say. */
export function projectsOf(notes: readonly ListNote[] | null, holders: readonly OrgHolder[]): OrgProjects {
  if (notes === null) return { kind: "failed" };
  const known = new Map<string, string>();
  // An id is somebody's own, so it wins over another's name.
  for (const holder of holders) known.set(botKey(holder.name), holder.id);
  for (const holder of holders) known.set(botKey(holder.id), holder.id);
  const of = new Map<string, OrgProject[]>();
  for (const note of notes) {
    if (!isProjectId(note.properties.id)) continue;
    const project = openProject(note);
    if (project === null) continue;
    const assignee = assigneeOf(note.properties);
    const names = assignee !== undefined ? [assignee] : project.started ? [...namesIn(note.properties.builder), ...namesIn(note.properties.owner)] : [];
    const holder = names.map((name) => known.get(botKey(name))).find((id) => id !== undefined);
    if (holder === undefined) continue;
    of.set(holder, [...(of.get(holder) ?? []), project]);
  }
  for (const [holder, list] of of) of.set(holder, list.sort((a, b) => comparePriority(a.priority, b.priority) || Number(b.started) - Number(a.started) || a.name.localeCompare(b.name)));
  return { kind: "ready", of };
}
