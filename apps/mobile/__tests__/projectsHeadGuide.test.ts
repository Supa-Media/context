/**
 * @jest-environment jsdom
 */

/**
 * The Projects Board's and Lanes' head, with the Projects redesign on (`projects/boardHead.ts`):
 *
 * - "New project" is on the title's row for somebody who may write, and not for a member.
 * - Four filter loops sit under the title: "Everything", "Mine", "Waiting on me", "Done"; "Everything" is picked by default.
 * - "Done" leaves only the finished cards; "Mine" only the viewer's; "Waiting on me" only the cards whose own lifecycle
 *   has an open step waiting on the viewer.
 * - "New project" writes "Untitled project" as a project note in this folder, and opens it.
 *
 * Sabotage: drop the `host.tasks` check and the member sees "New project"; make "Done" keep everything and the Done
 * check fails; read `me` as the wrong name and the Mine and Waiting checks fail.
 */

import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { forgetViews } from "../features/console/files/folderPage/viewMemory";
import { projectsLook, setProjectsRedesign } from "../features/console/files/folderPage/projectsLook";
import { clearBots, setBots } from "../features/console/faces/botIdentity";
import {
  BODIES,
  CAFE,
  NOTES,
  all,
  host,
  mount,
  navRecording,
  note,
  one,
  press,
  strip,
  unmountAll,
  windowOf,
  type Write,
  type Toast,
} from "./projectPage/fixtures";

// The café's front note has no status of its own, so the folder is a projects folder of projects (`projectRows`).
const PROJECTS = NOTES.map((each) => (each.path === `${CAFE}/overview.md` ? note("overview.md", {}, 1, "Café opening") : each));

const LEASE_LIFECYCLE = `${CAFE}/lease.lifecycle.csv`;
const HEAD = "id,step,type,owner,approvers,state,by,at,approved,note,due";
// The lease's own lifecycle: its one open step waits on Nora (the viewer) and on nobody else.
const LEASE_SHEET = [HEAD, 'sign,Sign the lease,blocking,Ada,"Nora",active,,,,,'].join("\n");
const WAITING_BODIES = { ...BODIES, [LEASE_LIFECYCLE]: LEASE_SHEET };

const page = (writes: Write[] | null, options: { files?: string[]; toasts?: Toast[]; bodies?: Record<string, string> } = {}) =>
  host(writes, { notes: PROJECTS, ...options });

const cardNames = (): string[] => all("folder-card").map((node) => strip(node.textContent));
const has = (names: string[], name: string) => names.some((each) => each.includes(name));

const lifecycleFor = () => ({
  io: {
    read: async () => ({ text: "", etag: "" }),
    write: async () => undefined,
  },
  me: ["Nora"],
});

beforeEach(() => {
  windowOf(1280);
  forgetViews();
  setBots([{ name: "Scout", keys: ["scout"] }]);
  setProjectsRedesign(true);
});
afterEach(() => {
  unmountAll();
  clearBots();
  setProjectsRedesign(null as unknown as boolean);
  projectsLook.redesign = false;
});

describe("the Projects Board's head with the redesign on", () => {
  test("New project is on the title's row for a writer, not for a member", async () => {
    await mount(page([], { files: [], toasts: [] }));
    await press(one("folder-view-board"));
    expect(one("projects-new-project").textContent).toContain("New project");

    unmountAll();
    await mount(page(null));
    await press(one("folder-view-board"));
    expect(all("projects-new-project")).toHaveLength(0);
  });

  test("the loops are one row that scrolls sideways, never wrapping (the UI/UX guide, call 4 A)", async () => {
    await mount(page([], { files: [], toasts: [] }));
    await press(one("folder-view-board"));
    const row = one("projects-loops") as HTMLElement;
    expect(getComputedStyle(row).overflowX).toMatch(/auto|scroll/);
    const words = row.firstElementChild as HTMLElement;
    expect(getComputedStyle(words).flexWrap).not.toBe("wrap");
  });

  test("the four loop words render, with Everything picked by default", async () => {
    await mount(page([], { files: [], toasts: [] }));
    await press(one("folder-view-board"));
    for (const word of ["Everything", "Mine", "Waiting on me", "Done"]) {
      expect(one("projects-loops").textContent).toContain(word);
    }
    // Everything is the default: every task card is drawn.
    expect(has(cardNames(), "Sign the lease")).toBe(true);
    expect(has(cardNames(), "Open the doors")).toBe(true);
    expect(has(cardNames(), "Take photos")).toBe(true);
  });

  test("Done leaves only the finished cards", async () => {
    await mount(page([], { files: [], toasts: [] }));
    await press(one("folder-view-board"));
    await press(one("projects-loop-done"));
    const names = cardNames();
    // The one finished task of the café is "Open the doors"; every other card is left out.
    expect(names).toHaveLength(1);
    expect(has(names, "Open the doors")).toBe(true);
    expect(has(names, "Sign the lease")).toBe(false);
    expect(has(names, "Take photos")).toBe(false);
  });

  test("Mine leaves only the viewer's cards", async () => {
    await mount(page([], { files: [], toasts: [] }));
    await press(one("folder-view-board"));
    await press(one("projects-loop-mine"));
    const names = cardNames();
    // Owned by @nora (the viewer), including a folder owned by her with others.
    expect(has(names, "Sign the lease")).toBe(true);
    expect(has(names, "Get the kitchen ready")).toBe(true);
    expect(has(names, "Take photos")).toBe(false);
    expect(has(names, "Write the opening-day post")).toBe(false);
    expect(has(names, "Open the doors")).toBe(false);
  });

  test("Waiting on me leaves only the cards whose own lifecycle waits on the viewer", async () => {
    await mount({ ...page([], { files: [], toasts: [], bodies: WAITING_BODIES }), lifecycle: lifecycleFor() });
    await press(one("folder-view-board"));
    await press(one("projects-loop-waiting"));
    const names = cardNames();
    expect(has(names, "Sign the lease")).toBe(true);
    expect(has(names, "Take photos")).toBe(false);
    expect(has(names, "Open the doors")).toBe(false);
  });

  test("New project names an Untitled project as a project note in this folder, and opens it", async () => {
    const files: string[] = [];
    const toasts: Toast[] = [];
    const opened: [string, string][] = [];
    const nav = navRecording(opened);
    await mount(page([], { files, toasts }), undefined, nav);
    await press(one("folder-view-board"));
    await press(one("projects-new-project"));
    expect(files).toHaveLength(1);
    expect(files[0]!.startsWith(`create ${CAFE}/Untitled project.md\n`)).toBe(true);
    expect(files[0]).toContain("id:\n");
    expect(files[0]).toMatch(/status: .*to do/i);
    // Opened: on a desktop page the new note's panel opens beside the Board (no navigation); a narrow page follows it.
    expect(opened).toEqual([]);
    expect(document.body.textContent).toContain("Untitled project");
  });
});
