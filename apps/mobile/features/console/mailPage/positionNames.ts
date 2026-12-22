/**
 * Positions by their names, never their ids (Dev2, 2026-12-17: "are you going to fix 'pos 1' 'pos 20' and all that
 * stuff?"). Mail between seats is addressed by permanent ID (`role:pos-20`, `inbox/mail/direct/pos-1--pos-20.md`), so
 * every place Agent Mail turns a mail name into words asks here first: a seat reads as its title from its
 * `organization/positions/<slug>/about.md`, with its holder beside it ("Product lead (Steve Jobs)").
 *
 * The directory is the workspace's chart (`project_authority { action: "chart" }`, the read the Org chart page makes),
 * set once the page has it. Until then, or for a seat the chart no longer has, a seat is "Position 20": still not an
 * id. Nothing here is a name written into code: every title and holder comes from the position notes.
 */

import { useSyncExternalStore } from "react";
import type { Position } from "../settings/organization/projectAuthority";
import { holderOf } from "../orgPage/orgTree";

const POSITION = /^(?:role:)?pos-([1-9]\d*)$/i;

let directory: ReadonlyMap<string, string> = new Map();
/** Each seat's title alone ("Operations lead"), and each holder's name by actor id ("muse" → "Muse"), for signer lines. */
let titles: ReadonlyMap<string, string> = new Map();
let actors: ReadonlyMap<string, string> = new Map();
let version = 0;
const listeners = new Set<() => void>();

/** The seat id a mail name names (`role:pos-20`, `pos-20`), or null for any other name. */
export function positionIdOf(name: string): string | null {
  const match = POSITION.exec(name.trim());
  return match === null ? null : `pos-${match[1]}`;
}

/** "Product lead (Steve Jobs)", "Designer" when vacant, the id when the note gives no title. */
export function positionLabel(position: Position, people: ReadonlyMap<string, string>, holderName: (actor: string) => string): string {
  const title = position.title?.trim() || null;
  const actor = holderOf(position, people);
  const holder = actor === null ? null : position.kind === "human" ? actor : holderName(actor);
  if (title === null) return holder ?? fallbackLabel(position.id);
  // "Finance lead", not "Finance lead (Finance)": a holder whose name the title already says adds nothing.
  return holder === null || title.toLowerCase().includes(holder.toLowerCase()) ? title : `${title} (${holder})`;
}

/** Each seat's words, by id, from the chart's positions. */
export function positionLabels(positions: readonly Position[], people: ReadonlyMap<string, string>, holderName: (actor: string) => string): Map<string, string> {
  const out = new Map<string, string>();
  for (const position of positions) {
    const id = positionIdOf(position.id);
    if (id !== null) out.set(id, positionLabel(position, people, holderName));
  }
  return out;
}

/** "Position 20": a seat the directory does not know yet, said in words rather than as its id. */
function fallbackLabel(id: string): string {
  const match = POSITION.exec(id);
  return match === null ? id : `Position ${match[1]}`;
}

/** The words for a mail name that is a seat, or null when it is not one. */
export function positionWords(name: string): string | null {
  const id = positionIdOf(name);
  if (id === null) return null;
  return directory.get(id) ?? fallbackLabel(id);
}

/** The words the chart gives a seat, or null when the chart is not read yet or has no such seat. */
export function knownPositionWords(name: string): string | null {
  const id = positionIdOf(name);
  return id === null ? null : (directory.get(id) ?? null);
}

/** A seat's title without its holder, or null when the chart has none for it. */
export function positionTitle(name: string): string | null {
  const id = positionIdOf(name);
  return id === null ? null : (titles.get(id) ?? null);
}

/** The name the chart gives a seat holder's actor id, or null when no seat in it is held by that actor. */
export function holderName(actor: string): string | null {
  return actors.get(actor) ?? null;
}

/** Titles alone and holder names by actor, from the chart's positions. */
export function seatDetails(positions: readonly Position[], people: ReadonlyMap<string, string>, nameFor: (actor: string) => string): { titles: Map<string, string>; actors: Map<string, string> } {
  const out = { titles: new Map<string, string>(), actors: new Map<string, string>() };
  for (const position of positions) {
    const id = positionIdOf(position.id);
    const title = position.title?.trim();
    if (id !== null && title) out.titles.set(id, title);
    const actor = position.actor?.trim();
    const holder = holderOf(position, people);
    if (actor && holder !== null) out.actors.set(actor, position.kind === "human" ? holder : nameFor(holder));
  }
  return out;
}

const same = (a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>) => a.size === b.size && [...a].every(([key, words]) => b.get(key) === words);

/** Replaces the directory (the open workspace's chart); an empty map clears it on a workspace change. */
export function setPositionNames(next: ReadonlyMap<string, string>, details: { titles: ReadonlyMap<string, string>; actors: ReadonlyMap<string, string> } = { titles: new Map(), actors: new Map() }): void {
  if (same(next, directory) && same(details.titles, titles) && same(details.actors, actors)) return;
  directory = next;
  titles = details.titles;
  actors = details.actors;
  version += 1;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Changes whenever the directory does, so a memo that turns names into words recomputes. */
export function usePositionNamesVersion(): number {
  return useSyncExternalStore(
    subscribe,
    () => version,
    () => version,
  );
}
