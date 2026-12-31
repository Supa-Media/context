/**
 * @jest-environment jsdom
 */

/**
 * WHAT A SCREEN READER IS TOLD (SUPA-344), none of which is drawn.
 *
 *  - the note's text box carries the note's name, on the element that has the
 *    focus, and follows the note when another one opens in the same editor;
 *  - the phone's web view is sent the same name, again on every `ready`;
 *  - a sheet cell's name says its value;
 *  - every `<Modal>` has a name, and every checked, selected or expanded
 *    state is said in the `aria-*` form too. react-native-web 0.21 drops the
 *    `accessibilityState` form without a word, so a pill that looked picked
 *    was announced like one that was not.
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { LiveEditor } from "../features/console/files/LiveEditor.web";
import { spokenCell } from "../features/console/files/sheet/spokenCell";
import { hostExtras } from "../features/console/files/webview/host/extras";
import { createHostBridge, themeVars } from "../features/console/files/webview/host";
import { mountGuest } from "../features/console/files/webview/guest";
import { darkColors } from "../features/design/tokens";
import type { ToGuest } from "../features/console/files/webview/protocol";
import { appScreensHere } from "./appScreens";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const teardown: (() => void)[] = [];
afterEach(() => {
  while (teardown.length > 0) teardown.pop()?.();
});

describe("the note's text box", () => {
  test("is named after the note, and renamed when another note opens in it", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    teardown.push(() => {
      act(() => root.unmount());
      container.remove();
    });
    const open = (name: string, notePath: string) =>
      act(() => {
        root.render(
          createElement(LiveEditor, {
            value: "# Words",
            editable: true,
            onChange: () => {},
            onSave: () => {},
            accessibilityLabel: name,
            notePath,
          }),
        );
      });

    open("alpha, note", "alpha.md");
    const box = () => container.querySelector('[role="textbox"]');
    expect(box()?.getAttribute("aria-label")).toBe("alpha, note");
    open("beta, note", "beta.md");
    expect(box()?.getAttribute("aria-label")).toBe("beta, note");
  });

  test("the phone's editor is sent the name once per change, and again when it reloads", () => {
    const sent: ToGuest[] = [];
    const extras = hostExtras((message) => sent.push(message), {});
    extras.setNoteName("alpha, note");
    extras.setNoteName("alpha, note");
    expect(sent.filter((m) => m.type === "note-name")).toEqual([expect.objectContaining({ name: "alpha, note" })]);

    const again: ToGuest[] = [];
    extras.resend((message) => again.push(message));
    expect(again).toContainEqual(expect.objectContaining({ type: "note-name", name: "alpha, note" }));
  });
});

describe("the phone's editor", () => {
  test("puts the name it is sent on its text box", () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    let deliver: (raw: string) => void = () => {};
    const host = createHostBridge((raw) => deliver(raw), { onChange: () => {}, onSave: () => {} });
    host.setDoc("# Words");
    host.setEditable(true);
    host.setTheme(themeVars(darkColors, "Menlo", true));
    host.setNoteName("alpha, note");
    mountGuest(
      root,
      {
        post: (message) => host.receive(JSON.stringify(message)),
        listen: (handler) => {
          deliver = handler;
        },
        schedule: (flush) => flush(),
      },
      document.documentElement,
    );
    const label = () => root.querySelector('[role="textbox"]')?.getAttribute("aria-label");
    expect(label()).toBe("alpha, note");
    host.setNoteName("beta, note");
    expect(label()).toBe("beta, note");
    root.remove();
  });
});

describe("a sheet cell", () => {
  test("says its value, that it is empty, or what is wrong with it", () => {
    expect(spokenCell("text", " Ada ")).toBe("Ada");
    expect(spokenCell("text", "")).toBe("empty");
    expect(spokenCell("checkbox", "true")).toBe("checked");
    expect(spokenCell("checkbox", "false")).toBe("not checked");
    expect(spokenCell("checkbox", "")).toBe("not checked");
    expect(spokenCell("checkbox", "maybe")).toBe("maybe, not true or false");
    expect(spokenCell("number", "ten")).toBe("ten, not a number");
  });
});

const ROOTS = ["features", ...appScreensHere].map((root) => path.join(__dirname, "..", root));

/** Every JSX element under `features/` and an app's own screens, with its tag and the names of its attributes. */
function elements(): { at: string; tag: string; attributes: Map<string, string> }[] {
  const found: { at: string; tag: string; attributes: Map<string, string> }[] = [];
  const files = ROOTS.flatMap((root) => readdirSync(root, { recursive: true, encoding: "utf8" }).map((file) => ({ file, full: path.join(root, file) })));
  for (const { file, full } of files) {
    if (!file.endsWith(".tsx")) continue;
    const text = readFileSync(full, "utf8");
    if (!text.includes("<Modal") && !text.includes("accessibilityState")) continue;
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (node: ts.Node): void => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const attributes = new Map<string, string>();
        for (const each of node.attributes.properties) {
          // A spread can carry the pair (`{...(on ? { "aria-pressed": true } : {})}`), so its text counts too.
          if (ts.isJsxAttribute(each)) attributes.set(each.name.getText(source), each.initializer?.getText(source) ?? "");
          else attributes.set(`...${each.getText(source)}`, "");
        }
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        found.push({ at: `${file}:${line}`, tag: node.tagName.getText(source), attributes });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

describe("the whole app", () => {
  const all = elements();

  test("every Modal has a name", () => {
    const modals = all.filter((each) => each.tag === "Modal");
    expect(modals.length).toBeGreaterThan(15);
    expect(modals.filter((each) => !each.attributes.has("aria-label")).map((each) => each.at)).toEqual([]);
  });

  test("a state in accessibilityState is said as aria-* as well", () => {
    // `selected` is said by whichever of these fits the role.
    const SAID_BY = {
      checked: ["aria-checked"],
      expanded: ["aria-expanded"],
      selected: ["aria-selected", "aria-pressed", "aria-checked", "aria-current"],
    };
    const silent: string[] = [];
    for (const { at, attributes } of all) {
      const state = attributes.get("accessibilityState");
      if (state === undefined) continue;
      const names = [...attributes.keys()].join(" ");
      for (const [key, forms] of Object.entries(SAID_BY)) {
        if (new RegExp(`\\b${key}\\b`).test(state) && !forms.some((form) => names.includes(form))) silent.push(`${at} ${key}`);
      }
    }
    expect(silent).toEqual([]);
  });
});
