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
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { FieldButton } from "../features/design/components/FieldButton";
import { TextField, type InputSize } from "../features/design/components/Input";
import { PanelMail } from "../features/e2e/areaPieces";
import { DuePanel, TagPanel } from "../features/console/files/folderPage/tasks/QuickAddParts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const source = (file: string) => readFileSync(join(__dirname, "../features", file), "utf8");

describe("the boxed one-line fields", () => {
  test.each([
    "admin/FeatureKit.tsx",
    "admin/FeatureGroups.tsx",
    "../../../packages/mail/screens/app/parts/FindList.tsx",
    "../../../packages/mail/screens/app/parts/GroupDetails.tsx",
    "../../../packages/mail/screens/app/parts/NewGroup.tsx",
    "../../../packages/mail/screens/app/parts/PickPeople.tsx",
    "console/files/PlacePicker.tsx",
    "console/files/folderPage/areas/PanelMail.tsx",
    "../../../packages/areas/screens/RoutineEditor.tsx",
    "console/files/folderPage/tasks/QuickAddParts.tsx",
    "console/files/sheet/MultiSelectSheet.tsx",
    "../../../packages/meetings/screens/RedoSummary.tsx",
    "console/plugins/PluginSuggestDialog.tsx",
  ])("%s draws no field of its own", (file) => {
    expect(source(file)).toMatch(/<TextField\b/);
    expect(source(file)).not.toMatch(/<TextInput\b(?!>)/);
  });

  test.each([
    "auth/PhoneNumberField.tsx",
    "console/files/TagsSheet.tsx",
    "console/files/shareDialog/RecipientPicker.tsx",
    "console/files/shareDialog/ShortLinkRow.tsx",
    "../../../packages/mail/screens/page/MailPage.tsx",
  ])("%s, with something to press or read beside the words, is a FieldBox", (file) => {
    expect(source(file)).toMatch(/<FieldBox\b/);
    expect(source(file)).not.toMatch(/<TextInput\b(?!>)/);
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
  return createElement(
    "div",
    null,
    createElement(TextField, { label: "Tell it something", size, testID: "field" }),
    createElement(FieldButton, { label: "Send", size, testID: "send" }),
  );
}

describe("a button beside a field", () => {
  // jsdom has no fine pointer, so 700 and 820 read as a tablet held in the hand.
  test.each<[number, InputSize, string]>([
    [390, "md", "48px"],
    [700, "md", "48px"],
    [820, "md", "48px"],
    [1440, "md", "36px"],
    [390, "sm", "48px"],
    [820, "sm", "48px"],
    [1440, "sm", "28px"],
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

  test.each([
    ["admin/FeatureKit.tsx", 2],
    ["admin/FeatureGroups.tsx", 2],
    ["console/files/folderPage/areas/PanelMail.tsx", 1],
    ["../../../packages/bots/screens/page/SeatMail.tsx", 1],
    ["console/files/folderPage/tasks/QuickAddComposer.tsx", 1],
  ])("%s draws the button beside its field with the field", (file, many) => {
    expect(source(file).match(/<FieldButton\b/g)).toHaveLength(many);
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

  test.each([
    ["an empty area message", "", "Write a message first."],
    ["one that is too long", "a".repeat(4001), "That's too long. Keep it under 4,000 characters."],
    ["one the mail format refuses", "[approval] Ship it", "That can't be sent the way it is written. Change the first words and try again."],
  ])("%s marks its box and says why in plain words", (_name, words, why) => {
    const tools = { notesIn: () => [], create: async () => undefined, me: "@nora", open: () => {} };
    mount(createElement(PanelMail, { area: "areas/finance", holder: "claude", label: () => "Claude", tools }));
    const field = submit("area-panel-mail-input", words);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(field.getAttribute("aria-describedby") ?? "")?.textContent).toBe(why);
    expect(document.querySelectorAll("[role='alert']")).toHaveLength(1);
  });

  test("a tag with a comma does the same", () => {
    mount(createElement(TagPanel, { suggestions: [], onAdd: () => {}, onClose: () => {} }));
    const field = submit("quick-add-tag-field", "a,b");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(field.getAttribute("aria-describedby") ?? "")?.textContent).toMatch(/can’t hold a comma/);
  });
});

/** A finger's press, in the order a phone's browser sends it, until something takes it. */
function tap(node: Element) {
  let through = true;
  for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "click"]) {
    act(() => {
      through = node.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
    });
  }
  return through;
}

describe("a press outside the date box or the tag box", () => {
  const boxes: [string, (onClose: () => void) => ReactElement, string][] = [
    ["date", (onClose: () => void) => createElement(DuePanel, { now: new Date("2026-12-24T12:00:00Z"), onPick: () => {}, onClose }), "quick-add-due-field"],
    ["tag", (onClose: () => void) => createElement(TagPanel, { suggestions: ["Kitchen"], onAdd: () => {}, onClose }), "quick-add-tag-suggestion"],
  ];

  test.each(boxes)("on a phone closes the %s box and presses nothing; a press in it does not", (_name, draw, inside) => {
    widthIs(390);
    let closed = 0;
    let pressed = 0;
    mount(createElement("div", null, draw(() => (closed += 1)), createElement("button", { id: "under", onClick: () => (pressed += 1) })));
    tap(document.querySelector(`[data-testid='${inside}']`)!);
    expect(closed).toBe(0);
    tap(document.getElementById("under")!);
    expect([closed, pressed]).toEqual([1, 0]);
    document.dispatchEvent(new Event("pointercancel"));
  });

  // Closing as the finger lands, before it is known to be a scroll, fails all of these.
  const drags: [string, readonly [string, number][]][] = [
    ["the browser scrolls with the finger", [["pointerdown", 0], ["pointercancel", 12]]],
    ["the page moves under the finger", [["pointerdown", 0], ["scroll", 0], ["pointerup", 0]]],
    ["the finger drags where nothing scrolls", [["pointerdown", 0], ["pointerup", 60]]],
    ["the finger stops a page that is still moving", [["scroll", 0], ["pointerdown", 0], ["pointerup", 0]]],
  ];

  test.each(drags.flatMap(([how, events]) => boxes.map(([name, draw]) => [name, how, events, draw] as const)))("on a phone the %s box stays when %s, and the next tap closes it", async (_name, _how, events, draw) => {
    widthIs(390);
    let closed = 0;
    mount(createElement("div", null, draw(() => (closed += 1)), createElement("p", { id: "page" }, "Words")));
    const page = document.getElementById("page")!;
    for (const [type, clientY] of events) act(() => void page.dispatchEvent(new MouseEvent(type, { bubbles: true, clientY })));
    expect(closed).toBe(0);
    await new Promise((settled) => setTimeout(settled, 150));
    tap(page);
    expect(closed).toBe(1);
  });

  test("on a computer it does what it was aimed at, and Escape closes the box", () => {
    widthIs(1440);
    let closed = 0;
    let pressed = 0;
    mount(createElement("div", null, boxes[0]![1](() => (closed += 1)), createElement("button", { id: "under", onClick: () => (pressed += 1) })));
    tap(document.getElementById("under")!);
    expect([closed, pressed]).toEqual([0, 1]);
    const field = document.querySelector("[data-testid='quick-add-due-field']")!;
    act(() => void field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(closed).toBe(1);
  });
});
