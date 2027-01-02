/**
 * Whose projects are whose, for the chart and the panel (Seyi, 2026-12-26: "can you add projects to the org chart as
 * well?"). Read from the project index's one answer (`FolderListSource.loadProjects`), never a note at a time. Pure.
 *
 * Which projects are open work, whose, and how each stands is the Projects app's to say (`FolderAppItems.openWork`); here its
 * names are matched to the chart's holders.
 */
import { botKey } from "@context/organization/host/faces";
import type { ListNote } from "@context/organization/host/notes";
import { appItems, comparePriority } from "@context/organization/host/page";
import type { OpenWork } from "@context/sdk/folder";
import type { OrgHolder } from "./model";

export type OrgProject = Omit<OpenWork, "whose">;

/** Each holder's projects by holder id, most urgent first; a holder with none is not in it. */
export type OrgProjects = { readonly kind: "loading" } | { readonly kind: "failed" } | { readonly kind: "ready"; readonly of: ReadonlyMap<string, readonly OrgProject[]> };

export const NO_PROJECTS: OrgProjects = { kind: "loading" };

/** Each holder's open projects. `notes` null: the index would not say. */
export function projectsOf(notes: readonly ListNote[] | null, holders: readonly OrgHolder[]): OrgProjects {
  if (notes === null) return { kind: "failed" };
  const known = new Map<string, string>();
  // An id is somebody's own, so it wins over another's name.
  for (const holder of holders) known.set(botKey(holder.name), holder.id);
  for (const holder of holders) known.set(botKey(holder.id), holder.id);
  const of = new Map<string, OrgProject[]>();
  for (const note of notes) {
    const project = appItems.openWork(note);
    if (project === null) continue;
    const holder = project.whose.map((name) => known.get(botKey(name))).find((id) => id !== undefined);
    if (holder === undefined) continue;
    of.set(holder, [...(of.get(holder) ?? []), project]);
  }
  for (const [holder, list] of of) of.set(holder, list.sort((a, b) => comparePriority(a.priority, b.priority) || Number(b.started) - Number(a.started) || a.name.localeCompare(b.name)));
  return { kind: "ready", of };
}
