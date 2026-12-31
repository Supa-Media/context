/**
 * @jest-environment jsdom
 */

/**
 * A rebuilt Projects page is drawn only for whoever has its switch on, and the old one is never drawn on the way there.
 *
 * Sabotage: read the switch with `useFlagWhereConnected` in `eitherPage.tsx` and "never the old one first" fails.
 */
import { afterEach, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mockFlags: readonly string[] | null = null;
jest.mock("convex/react", () => ({
  ...(jest.requireActual("convex/react") as object),
  useConvex: () => (mockFlags === null ? undefined : { watchQuery: () => ({ localQueryResult: () => mockFlags, onUpdate: () => () => undefined }) }),
}));

import { FLAGS } from "@context/shared/src/flags.cjs";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { eitherPage, rebuiltPages, REBUILT_PAGES_FLAG } from "../../../features/console/files/folderPage/appHost/eitherPage";

const drawn: string[] = [];
const Page = eitherPage(
  () => (drawn.push("old"), null),
  () => (drawn.push("rebuilt"), null),
);
function draw(): Set<string> {
  drawn.length = 0;
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Page as () => null)));
  act(() => root.unmount());
  return new Set(drawn);
}

afterEach(() => {
  mockFlags = null;
  rebuiltPages.forced = null;
});

test("the old page, signed out or without the switch", () => {
  expect(draw()).toEqual(new Set(["old"]));
  mockFlags = ["mail.in-notes"];
  expect(draw()).toEqual(new Set(["old"]));
});

test("the rebuilt page with the switch, and never the old one first", () => {
  mockFlags = [REBUILT_PAGES_FLAG];
  expect(draw()).toEqual(new Set(["rebuilt"]));
});

test("the switch is for staff until the pages are compared in use", () => {
  expect(FLAGS[REBUILT_PAGES_FLAG]).toMatchObject({ staff: true, defaultOn: false });
});
