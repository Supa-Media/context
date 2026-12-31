import type { ReactNode } from "react";
import type { MenuItem } from "../files/menuItem";
import { InkIcon } from "./makeMenu";

/** Everything the New key can begin, over one page of the phone or another. */
export type NewThing = "note" | "csv" | "drawing" | "meeting" | "message" | "group" | "project" | "position" | "area" | "workspace";

/** What this person can begin on the page they are on; each is absent where they cannot. */
export type News = Partial<Record<NewThing, () => void>>;

const WORDS: readonly { id: NewThing; label: string; alone: string; mark: ReactNode }[] = [
  { id: "note", label: "Note", alone: "New note", mark: <InkIcon name="file" /> },
  { id: "csv", label: "CSV", alone: "New CSV", mark: <InkIcon name="table" /> },
  { id: "drawing", label: "Drawing", alone: "New drawing", mark: <InkIcon name="pencil" /> },
  { id: "meeting", label: "Meeting", alone: "New meeting", mark: <InkIcon name="mic" /> },
  { id: "message", label: "Message", alone: "New message", mark: <InkIcon name="pencil" /> },
  { id: "group", label: "Group", alone: "New group", mark: <InkIcon name="people" /> },
  { id: "project", label: "Project", alone: "New project", mark: <InkIcon name="folderPlus" /> },
  { id: "position", label: "Position", alone: "New position", mark: <InkIcon name="person" /> },
  { id: "area", label: "Area", alone: "New area", mark: <InkIcon name="folder" /> },
  { id: "workspace", label: "Workspace", alone: "New workspace", mark: <InkIcon name="folderPlus" /> },
];

/** The New key: what it is called, and either the one thing a press begins or the menu it opens. */
export interface NewKey {
  label: string;
  /** Begins the one thing there is; absent where there are several. */
  onPress?: () => void;
  /** Several things, to pick from. */
  menu?: { items: MenuItem<NewThing>[]; onSelect: (id: NewThing) => void };
  /** The finger is down, so what it is likely to need can be read ahead. */
  onIntent?: () => void;
}

/** One thing is begun at once and several are a menu (Dev, 2026-12-27: "the plus should do different things on the different pages"). With nothing to begin there is no key. */
export function newKeyFor(news: News, onIntent?: () => void): NewKey | null {
  const there = WORDS.filter(({ id }) => news[id] !== undefined);
  const intent = onIntent === undefined ? {} : { onIntent };
  if (there.length === 0) return null;
  if (there.length === 1) return { label: there[0]!.alone, onPress: () => news[there[0]!.id]?.(), ...intent };
  return {
    label: "New",
    menu: { items: there.map(({ id, label, mark }) => ({ id, label, leading: mark, testID: `phone-new-${id}` })), onSelect: (id) => news[id]?.() },
    ...intent,
  };
}
