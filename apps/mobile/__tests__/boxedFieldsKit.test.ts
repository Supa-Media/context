/**
 * @jest-environment jsdom
 */

/**
 * The plain one-line boxes that each drew their own field are the kit's `TextField` (SUPA-337): one edge, one corner,
 * Button's heights, and the accent edge while typing. And a button beside a field takes the height the field is drawn
 * at, a touch tablet included, where `md` fields are 48.
 */
import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "../features/design/components/Button";
import { INPUT_HEIGHT, TextField, useFieldSize, type InputSize } from "../features/design/components/Input";
import { DuePanel, TagPanel } from "../features/console/files/folderPage/tasks/QuickAddParts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const source = (file: string) => readFileSync(join(__dirname, "../features", file), "utf8");

describe("the boxed one-line fields", () => {
  test.each([
    "admin/FeatureKit.tsx",
    "admin/FeatureGroups.tsx",
    "console/agentMail/parts/GroupDetails.tsx",
    "console/agentMail/parts/NewGroup.tsx",
    "console/files/folderPage/areas/PanelMail.tsx",
    "console/files/folderPage/tasks/QuickAddParts.tsx",
    "console/files/sheet/MultiSelectSheet.tsx",
    "console/panes/browsePane/RedoSummary.tsx",
    "console/plugins/PluginSuggestDialog.tsx",
  ])("%s draws no field of its own", (file) => {
    expect(source(file)).toMatch(/<TextField\b/);
    expect(source(file)).not.toMatch(/<TextInput\b(?!>)/);
  });

  test("the phone field's country search is the kit's; only the number beside its country is its own", () => {
    expect(source("auth/PhoneNumberField.tsx").match(/<TextInput\b(?!>)/g)).toHaveLength(1);
    expect(source("auth/PhoneNumberField.tsx")).toMatch(/<TextField\b/);
  });
});

function widthIs(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
  window.dispatchEvent(new Event("resize"));
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const undo of cleanups.splice(0)) undo();
  document.body.innerHTML = "";
});

function mount(element: ReturnType<typeof createElement>) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(element));
  cleanups.push(() => act(() => root.unmount()));
}
const height = (id: string) => getComputedStyle(document.querySelector(`[data-testid='${id}']`) as HTMLElement).height;

function Pair({ size }: { size: InputSize }) {
  const drawn = useFieldSize(size);
  return createElement(
    "div",
    null,
    createElement(TextField, { label: "Tell it something", size, testID: "field" }),
    createElement(Button, { label: "Send", size: drawn, style: { height: INPUT_HEIGHT[drawn] }, testID: "send" }),
  );
}

describe("a button beside a field", () => {
  // jsdom has no fine pointer, so 700 and 820 read as a tablet held in the hand.
  test.each<[number, InputSize, string]>([
    [390, "md", "48px"],
    [700, "md", "48px"],
    [820, "md", "48px"],
    [1440, "md", "36px"],
    [820, "sm", "28px"],
    [1440, "lg", "48px"],
  ])("at %i wide a %s field and its button are both %s", (width, size, expected) => {
    widthIs(width);
    mount(createElement(Pair, { size }));
    expect(height("field")).toBe(expected);
    expect(height("send")).toBe(expected);
  });

  test("a narrow computer window keeps 36", () => {
    const before = window.matchMedia;
    window.matchMedia = jest.fn(() => ({ matches: true })) as never;
    cleanups.push(() => {
      window.matchMedia = before;
    });
    widthIs(700);
    mount(createElement(Pair, { size: "md" }));
    expect(height("field")).toBe("36px");
    expect(height("send")).toBe("36px");
  });

  test("the job page's Send and Stop take the field's height", () => {
    expect(source("tex/page/TexJobPage.tsx")).toMatch(/useFieldSize\(/);
    expect(source("tex/page/TexJobPage.tsx").match(/<Button[^>]*height: INPUT_HEIGHT\[steerSize\]/g)).toHaveLength(2);
    expect(source("tex/page/TexJobPage.tsx")).not.toMatch(/<Button[^>]*size=\{wide \?/);
  });
});

function submit(id: string, words: string) {
  const field = document.querySelector(`[data-testid='${id}']`) as HTMLInputElement;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => void field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  return field;
}

describe("a refused word is the field's own error", () => {
  test("a day that isn't one marks the field and is read out with it", () => {
    mount(createElement(DuePanel, { now: new Date("2026-12-24T12:00:00Z"), onPick: () => {}, onClose: () => {} }));
    const field = submit("quick-add-due-field", "soonish");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    const note = document.getElementById(field.getAttribute("aria-describedby") ?? "");
    expect(note?.textContent).toBe("That isn’t a day. Try Oct 3.");
    expect(document.querySelectorAll("[role='alert']")).toHaveLength(1);
  });

  test("a tag with a comma does the same", () => {
    mount(createElement(TagPanel, { suggestions: [], onAdd: () => {}, onClose: () => {} }));
    const field = submit("quick-add-tag-field", "a,b");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(field.getAttribute("aria-describedby") ?? "")?.textContent).toMatch(/can’t hold a comma/);
  });
});
