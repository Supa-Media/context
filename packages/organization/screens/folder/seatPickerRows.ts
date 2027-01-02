/**
 * What the area panel's Owner and Delegate list says (`SeatPicker.tsx`), worked out apart from how it is drawn: Nobody
 * (and Tex, for a delegate) first, then people (for an owner), then the bots grouped by whose they are with the area
 * owner's first, then the workspace's plain agents, folded (Sayo's pick A, 2026-12-08; built for Dev, 2026-12-22).
 */

import { botLabel, type OwnedArea } from "@context/shared/src/areaBots.cjs";
import { assistantOf, type Card, NO_OTHER_BOT } from "@context/organization/host/bots";
import type { Face } from "@context/organization/host/faces";
import { folderLabel } from "@context/organization/host/places";

export const NOBODY = "__nobody__";

export interface PickRow {
  readonly id: string;
  readonly name: string;
  /** One line under the name: what it is, and what it holds. */
  readonly role: string;
  /** The words a search reads, whose bot it is included: never "No area yet", which every idle bot says. */
  readonly find: string;
  readonly face: Face | null;
}

export interface PickGroup {
  readonly title: string;
  readonly rows: readonly PickRow[];
  /** Drawn as one "Show 6 other agents" line until opened or searched. */
  readonly folded?: boolean;
}

export interface PickerInput {
  readonly which: "owner" | "delegate";
  /** The area's owner: their bots come first. */
  readonly owner: string | null;
  /** The people an area can go to; read for an owner only, because a person is never a delegate. */
  readonly people: readonly string[];
  readonly bots: readonly string[];
  readonly plain: readonly string[];
  readonly cardFor: (holder: string, kind: Card["kind"]) => Card;
  readonly label: (owner: string) => string;
  readonly faceOf: (owner: string | null) => Face;
  readonly ownedAreas?: (holder: string) => readonly OwnedArea[];
}

const key = (word: string) => word.trim().toLowerCase();

/** A name drawn as a name: "relay" is "Relay". Only how it is drawn; the saved word is unchanged. */
const named = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

export function pickerGroups(input: PickerInput): PickGroup[] {
  const row = (word: string, what: string, whose = ""): PickRow => {
    const areas = (input.ownedAreas?.(word) ?? []).map((area) => area.title ?? folderLabel(area.folder));
    const holds = areas.length === 0 ? "No area yet" : areas.length <= 2 ? `Holds ${areas.join(" and ")}` : `Holds ${areas[0]} and ${areas.length - 1} more`;
    const name = named(input.label(word));
    return { id: word, name, role: what === "" ? holds : `${what} · ${holds}`, find: [name, what, whose, ...areas].join(" ").toLowerCase(), face: input.faceOf(word) };
  };
  const byName = (a: PickRow, b: PickRow) => a.name.localeCompare(b.name);

  const botsOf = (person: string) => (person === "" ? "Other bots" : `${named(input.label(person).replace(/^@/, ""))}'s bots`);

  // Bots by whose they are, however the card typed the handle.
  const whose = new Map<string, { person: string; bots: PickRow[] }>();
  for (const bot of input.bots) {
    const card = input.cardFor(bot, "agent");
    const person = card.belongsTo.trim();
    const group = whose.get(key(person)) ?? { person, bots: [] };
    group.bots.push(row(bot, named(botLabel(card.bot)) || "Bot", `${person} ${botsOf(person)}`));
    whose.set(key(person), group);
  }
  // The owner's first, then by name, and bots whose card names nobody last.
  const rank = (person: string) => (person === "" ? 2 : input.owner !== null && key(person) === key(input.owner) ? 0 : 1);
  const botGroups = [...whose.values()]
    .sort((a, b) => rank(a.person) - rank(b.person) || a.person.localeCompare(b.person))
    .map(({ person, bots }) => ({
      title: botsOf(person),
      rows: bots.sort(byName),
    }));

  // With an executive assistant on the owner's card, an area naming no bot still shows them, so the row says that.
  // It is never found by the assistant's name: Enter picks the first row found, which must be that bot's own.
  const assistant = input.which === "delegate" && input.owner !== null ? assistantOf(input.cardFor(input.owner, "person")) : null;
  const nobody: PickRow =
    assistant === null
      ? { id: NOBODY, name: "Nobody", role: input.which === "owner" ? "No owner here" : "No one acts for the owner here", find: "nobody", face: null }
      : { id: NOBODY, name: NO_OTHER_BOT, role: `${named(input.label(assistant))} is ${input.label(input.owner!)}'s executive assistant`, find: "nobody no other", face: null };
  const tex: PickRow = { id: "Tex", name: "Tex", role: "Texting assistant", find: "tex texting assistant", face: input.faceOf("Tex") };
  return [
    { title: "", rows: input.which === "owner" ? [nobody] : [nobody, tex] },
    ...(input.which === "owner" ? [{ title: "People", rows: input.people.map((person) => row(person, "")) }] : []),
    ...botGroups,
    { title: "Other agents", rows: input.plain.map((agent) => row(agent, "Agent")).sort(byName), folded: true },
  ].filter((group) => group.rows.length > 0);
}

/** The groups with only the rows that hold every typed word; a group with none left is gone. */
export function findInGroups(groups: readonly PickGroup[], query: string): PickGroup[] {
  const words = key(query).split(/\s+/).filter((word) => word !== "");
  if (words.length === 0) return [...groups];
  return groups.map((group) => ({ ...group, rows: group.rows.filter((row) => words.every((word) => row.find.includes(word))) })).filter((group) => group.rows.length > 0);
}
