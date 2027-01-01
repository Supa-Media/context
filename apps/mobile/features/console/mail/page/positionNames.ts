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
import type { Position } from "../../organization/settings/projectAuthority";
import { holderOf } from "../../appDoors/organization/names";

const POSITION = /^(?:role:)?pos-([1-9]\d*)$/i;

let directory: ReadonlyMap<string, string> = new Map();
/** Each seat's title alone ("Operations lead"), and each holder's name by actor id ("muse" → "Muse"), for signer lines. */
let titles: ReadonlyMap<string, string> = new Map();
let actors: ReadonlyMap<string, string> = new Map();
/** Each seat's title and holder apart, by id: a position conversation's head names both (SUPA-234 mock). */
let sides: ReadonlyMap<string, PositionSide> = new Map();

/** A seat's title and who holds it now; `holder` is null when the seat is vacant. */
export interface PositionSide {
  readonly title: string;
  readonly holder: string | null;
  /** The holder as the chart names them (`@ada`, `muse`), to tell the reader's own seat; absent when vacant. */
  readonly actor?: string;
}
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

/** A seat's title and holder apart: "Product lead" and "Steve Jobs"; the title falls back to the holder, then "Position 20". */
export function positionSide(position: Position, people: ReadonlyMap<string, string>, holderName: (actor: string) => string): PositionSide {
  const actor = holderOf(position, people);
  const holder = actor === null ? null : position.kind === "human" ? actor : holderName(actor);
  return { title: position.title?.trim() || holder || fallbackLabel(position.id), holder, ...(actor === null ? {} : { actor }) };
}

/** Each seat's title and holder, by id, from the chart's positions. */
export function positionSidesOf(positions: readonly Position[], people: ReadonlyMap<string, string>, holderName: (actor: string) => string): Map<string, PositionSide> {
  const out = new Map<string, PositionSide>();
  for (const position of positions) {
    const id = positionIdOf(position.id);
    if (id !== null) out.set(id, positionSide(position, people, holderName));
  }
  return out;
}

/**
 * The two seats of a position conversation's note (`inbox/mail/direct/pos-1--pos-20.md`), each as its title and holder,
 * or null for any other note. A seat the chart has not named yet is "Position 20" with no holder known.
 */
export function positionPairOf(path: string): readonly [PositionSide & { known: boolean }, PositionSide & { known: boolean }] | null {
  const match = /(?:^|\/)mail\/direct\/(pos-[1-9]\d*)--(pos-[1-9]\d*)\.md$/i.exec(path);
  if (match === null) return null;
  const side = (id: string) => {
    const known = sides.get(id.toLowerCase());
    return known === undefined ? { title: fallbackLabel(id), holder: null, known: false } : { ...known, known: true };
  };
  return [side(match[1]!), side(match[2]!)];
}

/** Who holds the seat a mail name names (`role:pos-2` → `muse`), as the chart names them; null for no seat, a vacant one or an unread chart. */
export function seatActorOf(name: string): string | null {
  const id = positionIdOf(name);
  return id === null ? null : (sides.get(id)?.actor ?? null);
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

/** Titles alone, holder names by actor, and each seat's title and holder apart, from the chart's positions. */
export function seatDetails(positions: readonly Position[], people: ReadonlyMap<string, string>, nameFor: (actor: string) => string): { titles: Map<string, string>; actors: Map<string, string>; sides: Map<string, PositionSide> } {
  const out = { titles: new Map<string, string>(), actors: new Map<string, string>(), sides: positionSidesOf(positions, people, nameFor) };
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
export function setPositionNames(
  next: ReadonlyMap<string, string>,
  details: { titles: ReadonlyMap<string, string>; actors: ReadonlyMap<string, string>; sides?: ReadonlyMap<string, PositionSide> } = { titles: new Map(), actors: new Map() },
): void {
  const nextSides = details.sides ?? new Map<string, PositionSide>();
  const sameSides = nextSides.size === sides.size && [...nextSides].every(([id, side]) => sides.get(id)?.title === side.title && sides.get(id)?.holder === side.holder && sides.get(id)?.actor === side.actor);
  if (sameSides && same(next, directory) && same(details.titles, titles) && same(details.actors, actors)) return;
  directory = next;
  titles = details.titles;
  actors = details.actors;
  sides = nextSides;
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
