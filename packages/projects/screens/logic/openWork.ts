/**
 * Whose a project's work is and how it stands, for the org chart (Seyi, 2026-12-26: "can you add projects to the org
 * chart as well?"). The chart matches the names to whoever it knows (`packages/organization/screens/app/orgProjects.ts`). Pure.
 *
 * - A project is its `assignee:`'s. One being worked on with none is held by the first of its `builder:`, then its
 *   `owner:`, that the chart knows, as the gateway's check-in has it (`packages/projects/rules/ownedProjects.js`).
 * - Finished ones, and ones put off (the backlog, parked, paused, the archive), are nobody's work now and are left out.
 * - Its state is the Projects page's own words (`cardStatus`), read from its lifecycle where the index carries it.
 */
import { assigneeOf, priorityOf, statusGroupOf, type ListNote, type OpenWork, type PropertyValue } from "@context/sdk/folder";
import { cardStatus } from "./cardStatus";
import { currentSteps, deriveProjectStatus, parseLifecycle } from "./lifecycle";
import { projectName } from "./projectFilters";
import { isProjectId } from "./projectIds";

/** Put off on purpose, or over: nobody's work now (the gateway's own words, `projectTimeline.js`). */
const RESTING = /^(done|complete|completed|shipped|live|archived|cancell?ed|paused|parked|deferred|on hold|backlog|idea)\b/i;
const PUT_AWAY = /(^|\/)(\d-)?(backlog|archive)\//i;

const said = (value: PropertyValue | undefined): string => (typeof value === "string" ? value : (value ?? []).join(", ")).trim();
/** Every name a `builder:` or `owner:` line holds, brackets included, as the gateway reads them. */
const namesIn = (value: PropertyValue | undefined): string[] =>
  said(value).replace(/[()[\]]/g, ",").split(/,|;|\/|\band\b|\bwith\b|\bco-owner\b|\bco-builder\b/i).map((each) => each.trim()).filter(Boolean);

/** The project in `note` as its holder has it, or null where it is none, or nobody's work now. */
export function openWork(note: ListNote): OpenWork | null {
  if (!isProjectId(note.properties.id)) return null;
  if (PUT_AWAY.test(note.path)) return null;
  const sheet = note.lifecycle?.own === true ? note.lifecycle.text : null;
  const steps = sheet === null ? [] : parseLifecycle(sheet);
  const status = deriveProjectStatus(steps, said(note.properties.status));
  if (RESTING.test(status) || RESTING.test(said(note.properties.status))) return null;
  const group = statusGroupOf(status);
  if (group === "done" || currentSteps(steps)[0]?.state === "parked") return null;
  const started = group !== "not-started" && status.toLowerCase() !== "not started";
  const state: OpenWork["state"] =
    steps.length > 0 ? cardStatus(steps, false) : /^(blocked|stalled)\b/i.test(status) ? { tone: "blocked", words: "Blocked" } : started ? { tone: "track", words: "On track" } : { tone: "quiet", words: "Not started" };
  const assignee = assigneeOf(note.properties);
  const whose = assignee !== undefined ? [assignee] : started ? [...namesIn(note.properties.builder), ...namesIn(note.properties.owner)] : [];
  return { path: note.path, name: projectName(note), priority: priorityOf(note.properties), started, state, whose };
}
