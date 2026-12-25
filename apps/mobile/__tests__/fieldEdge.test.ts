/**
 * @jest-environment jsdom
 */

/**
 * A field that turns the browser's outline off says it has the caret some
 * other way: the box round it takes the accent edge, `TextField`'s own mark
 * (SUPA-344). Seven boxes hold more than a field, so they draw their own box,
 * and each showed only a caret. The meeting note's is in
 * `asidePanelRender.test.ts`, which mounts a live meeting.
 *
 * SABOTAGE: `edge: null` in `design/fieldEdge.ts` fails every case; dropping
 * `edge` from one box, or `{...marks}` from its field, fails that one.
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { FindList } from "../features/console/agentMail/parts/FindList";
import { PickPeople } from "../features/console/agentMail/parts/PickPeople";
import { PlacePicker } from "../features/console/files/PlacePicker";
import { TagsSheet } from "../features/console/files/TagsSheet";
import { RoutineEditor } from "../features/console/files/folderPage/areas/RoutineEditor";
import { ShortLinkRow } from "../features/console/files/shareDialog/ShortLinkRow";
import { TextField } from "../features/design/components/Input";
import { darkColors } from "../features/design/tokens";
import { useColors } from "../features/design/theme";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const undo of cleanups.splice(0)) undo();
});

let accent: string = darkColors.accent;
function Accent() {
  accent = useColors().accent;
  return null;
}

async function mount(element: ReactElement): Promise<HTMLElement> {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  cleanups.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  const initialMetrics = { frame: { x: 0, y: 0, width: 1440, height: 900 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
  await act(async () => root.render(createElement(SafeAreaProvider, { initialMetrics }, createElement(Accent), element)));
  return container;
}

/** A colour as the browser spells it, so a hex and an `rgb()` compare. */
function spelled(color: string): string {
  const probe = document.createElement("div");
  probe.style.color = color;
  return probe.style.color;
}
/** The nearest box with a border round `field`, the field itself included. */
function boxOf(field: HTMLElement): HTMLElement {
  for (let at: HTMLElement | null = field; at !== null; at = at.parentElement) {
    if (parseFloat(getComputedStyle(at).borderTopWidth) > 0) return at;
  }
  throw new Error("no box round the field");
}
const edgeOf = (box: HTMLElement) => spelled(getComputedStyle(box).borderTopColor);

const nobody = new Set<string>();
/** Finds nobody: the field is what is looked at. */
const quiet = { search: async () => ({ found: [], hits: [], older: null }) };
const none = () => {};
const routine = { name: "Pipeline check", repeats: "Weekly", folder: "weekly", days: [0], times: ["9 am"], everyHours: 1, paused: false, monthDay: null };
const link = { shareId: "s1", token: "t", recipient: "Anyone", audience: "anyone", entryPath: "a.md", titleInPreview: false };

const FIELDS: [string, string, () => ReactElement][] = [
  ["a group's people", "Who is in it", () => createElement(PickPeople, { api: quiet, me: "me", yours: nobody, inIt: [], picked: [], onPicked: none, most: 5, onEscape: none } as never)],
  [
    "Agent Mail's search",
    "Search Agent Mail",
    () =>
      createElement(FindList, {
        mode: "find", q: "", onQ: none, api: quiet, held: () => null, recent: [], people: new Map(), now: 0, sides: () => [],
        onClose: none, onTex: null, onGroup: null, yours: nobody, onPerson: none, onHit: none, onChat: none,
      } as never),
  ],
  ["a folder's tags", "Add a tag", () => createElement(TagsSheet, { name: "Acme", initial: [], known: [], workspaceLabel: "Northwind", onCancel: none, onSave: async () => null })],
  ["the place picker", "Find a folder", () => createElement(PlacePicker, { folders: ["people"], rootLabel: "Northwind", initial: "", onBack: none, confirmLabel: () => "Move", onPick: none })],
  ["a short link", "Short link name", () => createElement(ShortLinkRow, { handle: "nora", compact: false, share: link, onSetSlug: async () => true } as never)],
  ["a new routine's name", "Routine name", () => createElement(RoutineEditor, { area: "growth", root: "areas", draft: routine, onCreate: async () => null, onDone: none } as never)],
  ["a routine's name", "Routine name", () => createElement(RoutineEditor, { area: "growth", root: "areas", draft: routine, path: "areas/growth/weekly/a.md", onChange: async () => null, onDone: none } as never)],
  // The kit's own, so the two marks cannot part.
  ["the kit's field", "Name", () => createElement(TextField, { label: "Name", labelHidden: true })],
];

describe("the box takes the accent edge while its field has the caret, and gives it back", () => {
  test.each(FIELDS)("%s", async (_name, label, draw) => {
    const container = await mount(draw());
    const find = () => container.ownerDocument.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
    if (find() === null) {
      // The short link is behind its Add.
      const open = container.querySelector<HTMLElement>(`[data-testid="share-short-link-add"]`);
      await act(async () => open?.click());
    }
    const field = find()!;
    expect(field).not.toBeNull();
    // Some take the caret as they open.
    await act(async () => field.blur());
    const box = boxOf(field);
    const width = getComputedStyle(box).borderTopWidth;
    expect(edgeOf(box)).not.toBe(spelled(accent));

    await act(async () => field.focus());
    expect(edgeOf(box)).toBe(spelled(accent));
    // The line changes colour; nothing moves.
    expect(getComputedStyle(box).borderTopWidth).toBe(width);

    await act(async () => field.blur());
    expect(edgeOf(box)).not.toBe(spelled(accent));
  });
});
