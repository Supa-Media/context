/**
 * @jest-environment jsdom
 *
 * The Work tab's two places, and how the bar leaves one page for another.
 *
 * SABOTAGE: drop the `push` in `goHome` and the tests of leaving Mail and Organization fail; let `projects` always
 * select, and the one of a page over the Projects folder fails.
 */
import { beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { ConsoleData } from "../../features/console/types";
import { hasProjects, usePhoneWork } from "../../features/console/phoneShell/usePhoneWork";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const push = jest.fn();
const select = jest.fn(() => true);
const page = (open: boolean) => ({ open, openOrg: jest.fn(), closeOrg: jest.fn(), openMail: jest.fn(), closeMail: jest.fn() });
const listings = { "": { entries: [{ path: "projects", kind: "folder" }] } };
type Input = Parameters<typeof usePhoneWork>[0];
function use({ at = "a.md" as string | null, mail = page(false), org = page(false) as ReturnType<typeof page> | null, lists = listings as object } = {}) {
  let got: ReturnType<typeof usePhoneWork> | null = null;
  const data = { files: { selectedPath: at, listings: lists, select, deselect: jest.fn(() => true) }, contexts: [{ id: "w1", slug: "harbor" }], selectedContextId: "w1" } as unknown as ConsoleData;
  const root = createRoot(document.createElement("div"));
  const Probe = () => ((got = usePhoneWork({ data, router: { push }, mail, org: org ?? undefined } as unknown as Input)), null);
  act(() => root.render(createElement(Probe)));
  return got! as ReturnType<typeof usePhoneWork>;
}
beforeEach(() => {
  push.mockClear();
  select.mockClear();
});

test("says which of the two is on screen", () => {
  expect(use().work.at).toBeNull();
  expect(use({ at: "projects" }).work.at).toBe("projects");
  expect(use({ at: "projects/refit.md" }).work.at).toBeNull();
  expect(use({ at: "projects", org: page(true) }).work.at).toBe("org");
  // Mail is over everything.
  expect(use({ at: "projects", mail: page(true) }).work.at).toBeNull();
});

test("offers only what this workspace has", () => {
  expect(use({ org: null }).work.org).toBeNull();
  expect(use({ lists: { "": { entries: [] } } }).work.projects).toBeNull();
  expect(hasProjects({}, "projects")).toBe(true);
});

test("Projects selects the folder, and where it already is, puts away the page over it", () => {
  use().work.projects!();
  expect(select).toHaveBeenCalledWith("projects");
  select.mockClear();
  const org = page(true);
  use({ at: "projects", org }).work.projects!();
  expect(org.closeOrg).toHaveBeenCalledTimes(1);
  expect(select).not.toHaveBeenCalled();
});

test("Home leaves Mail or Organization for the notes, and moves nothing twice from a note", () => {
  use().goHome();
  expect(push).not.toHaveBeenCalled();
  use({ mail: page(true) }).goHome();
  use({ org: page(true) }).goHome();
  expect(push).toHaveBeenCalledTimes(2);
  expect(String((push.mock.calls as unknown[][])[0]![0])).toContain("harbor");
});
