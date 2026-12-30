/**
 * @jest-environment jsdom
 */

import { afterEach, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

import { ThemeProvider } from "../features/design/theme";
import { MeetingsDestination } from "../features/console/settings/panels/MeetingsDestination";

const roots: (() => void)[] = [];
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
});

function mount(kind: string) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(() => act(() => root.unmount()));
  act(() => {
    root.render(createElement(ThemeProvider, {
      scheme: "dark",
      children: createElement(MeetingsDestination, { kind }),
    }));
  });
  return container;
}

test("personal settings show the fixed monthly address without an editor", () => {
  const row = mount("personal");
  expect(row.textContent).toContain("meetings / YYYY-MM");
  expect(row.querySelector('input, button, [role="button"]')).toBeNull();
});

test("shared settings point to the personal workspace", () => {
  expect(mount("shared").textContent).toContain("In your personal workspace");
});
