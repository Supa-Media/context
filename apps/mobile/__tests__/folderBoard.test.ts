/**
 * @jest-environment jsdom
 */

/**
 * A PROJECT'S BOARD: BACKLOG AS A SMALL BOX, THEN ITS STATUSES AS COLUMNS.
 *
 * The approved Board (owner, 2026-09-28; the rail became a box on
 * 2026-10-11): a small Backlog box above the columns — how many are parked,
 * pressed to open Backlog as a column, and somewhere to drop a card to park
 * it, with a tall drop place at the left while a card is in the air — then
 * To do, In progress and Finished. Tasks only; a plain note is never a card. A card
 * reads its priority and first tag, its name, how far along it is ("2 of 3
 * done", with a bar) for a task that holds subtasks, when it is due, and
 * whose it is as a face. A list with no Backlog word has no box. A member
 * moves nothing.
 */

import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { forgetViews } from "../features/console/files/folderPage/viewMemory";
import { projectsLook, setProjectsRedesign } from "../features/console/files/folderPage/projectsLook";
import { clearBots, setBots } from "../features/console/faces/botIdentity";
import { CAFE, LISTING, NOTES, all, drag, entry, host, mount, note, one, press, strip, unmountAll, windowOf, type Toast, type Write } from "./projectPage/fixtures";

beforeEach(() => {
  windowOf(1280);
  forgetViews();
  // The workspace's bot: an agent owner while the folder declares no list (never a model's name).
  setBots([{ name: "Scout", keys: ["scout"] }]);
  try {
    localStorage.clear();
  } catch {
    // no storage in this environment
  }
});
afterEach(() => {
  unmountAll();
  clearBots();
});

const column = (label: string) => all("folder-board-column").find((node) => node.getAttribute("aria-label")?.startsWith(`${label},`));
const DAY = 24 * 60 * 60 * 1000;
const card = (name: string) => all("folder-card-drag").find((node) => strip(node.textContent).includes(name))!;

async function board(writes: Write[] | null, notes = NOTES, listing = LISTING) {
  const mounted = await mount(host(writes, { notes }), listing);
  await press(one("folder-view-board"));
  return mounted;
}

async function dragOnto(name: string, target: HTMLElement) {
  const data = new Map<string, string>();
  await act(async () => void card(name).dispatchEvent(drag("dragstart", data)));
  const over = drag("dragover", data);
  await act(async () => void target.dispatchEvent(over));
  await act(async () => void target.dispatchEvent(drag("drop", data)));
  return over;
}

describe("the board", () => {
  test("parks Backlog in a small box, and draws the other statuses as columns of tasks", async () => {
    await board([]);
    expect(one("folder-board-backlog-box").getAttribute("aria-label")).toBe("Backlog, 1");
    expect(strip(one("folder-board-backlog-box").textContent)).toContain("1");
    expect(all("folder-board-column").map((node) => node.getAttribute("aria-label"))).toEqual(["To do, 3", "In progress, 1", "Finished, 1"]);
    // Parked cards are out of the way, and plain notes are never cards.
    const names = all("folder-card").map((node) => strip(node.textContent)).join("|");
    expect(names).not.toMatch(/Loyalty cards|Opening budget|layout sketch/);
    // No column and no sideways words for Backlog until it is asked for.
    expect(all("folder-board-backlog")).toHaveLength(0);
    expect(strip(one("folder-board").textContent)).not.toContain("ideas and later work");
    // Pressing the box opens Backlog as the first column, and pressing it again folds it away.
    await press(one("folder-board-backlog-box"));
    expect(one("folder-board-backlog-box").getAttribute("aria-expanded")).toBe("true");
    expect(strip(one("folder-board-backlog").textContent)).toContain("Loyalty cards");
    await press(one("folder-board-backlog-box"));
    expect(all("folder-board-backlog")).toHaveLength(0);
    expect(one("folder-board-backlog-box").getAttribute("aria-expanded")).toBe("false");
  });

  test("a lifted card opens a tall drop place at the left, and dropping it there parks it", async () => {
    const writes: Write[] = [];
    await board(writes);
    expect(all("folder-board-backlog-drop")).toHaveLength(0);
    const data = new Map<string, string>();
    await act(async () => void card("Sign the lease").dispatchEvent(drag("dragstart", data)));
    // A beat after the lift, never inside dragstart: changing the layout there can cancel the drag.
    await act(async () => void (await new Promise((done) => setTimeout(done, 0))));
    const place = one("folder-board-backlog-drop");
    const over = drag("dragover", data);
    await act(async () => void place.dispatchEvent(over));
    expect(over.defaultPrevented).toBe(true);
    await act(async () => void place.dispatchEvent(drag("drop", data)));
    expect(writes).toEqual([[`${CAFE}/lease.md`, "status", "backlog", undefined]]);
    // Dropped, the place closes again.
    expect(all("folder-board-backlog-drop")).toHaveLength(0);
  });

  test("a card dropped on the box is parked: its status becomes the list's Backlog word", async () => {
    const writes: Write[] = [];
    await board(writes);
    const over = await dragOnto("Sign the lease", one("folder-board-backlog-box"));
    expect(over.defaultPrevented).toBe(true);
    expect(writes).toEqual([[`${CAFE}/lease.md`, "status", "backlog", undefined]]);
    expect(one("folder-board-backlog-box").getAttribute("aria-label")).toBe("Backlog, 2");
  });

  test("a card still moves between columns as it always has", async () => {
    const writes: Write[] = [];
    await board(writes);
    await dragOnto("Take photos", column("In progress")!);
    expect(writes).toEqual([[`${CAFE}/photos.md`, "status", "in progress", undefined]]);
  });

  test("a card reads priority and first tag, name, progress, due and whose it is — never p0", async () => {
    const { container } = await board([]);
    const lease = card("Sign the lease");
    expect(one("priority-urgent", lease).getAttribute("aria-label")).toBe("Urgent");
    expect(strip(one("folder-card-tag", lease).textContent)).toBe("Setup");
    expect(strip(one("folder-card-due", lease).textContent)).toBe("Due Oct 2, 2020");
    expect(one("owner-face-person", lease)).toBeDefined();
    const kitchen = card("Get the kitchen ready");
    // Only the first tag: the rest are the task's to show when it is opened.
    expect(all("folder-card-tag", kitchen).map((node) => strip(node.textContent))).toEqual(["Kitchen"]);
    expect(strip(one("folder-card-progress", kitchen).textContent)).toBe("2/3");
    expect(one("folder-card-bar", kitchen).getAttribute("aria-valuenow")).toBe("2");
    expect(strip(one("folder-card-more-owners", kitchen).textContent)).toBe("+1");
    expect(one("owner-face-agent", card("opening-day post"))).toBeDefined();
    expect(one("owner-face-nobody", card("Take photos"))).toBeDefined();
    expect(all("folder-card-progress", card("Take photos"))).toHaveLength(0);
    expect(strip(container.textContent)).not.toMatch(/\bp[0-3]\b/i);
  });

  test("a long Finished column shows its first few and says how many more", async () => {
    const done = Array.from({ length: 8 }, (_, at) => note(`done-${at}.md`, { status: "finished" }, 20 + at, `Done ${at}`));
    const listing = { ...LISTING, entries: [...LISTING.entries, ...done.map((each) => entry("file", each.path))] };
    await board([], [...NOTES, ...done], listing);
    expect(all("folder-card", column("Finished")!)).toHaveLength(5);
    await press(one("folder-board-more"));
    expect(all("folder-card", column("Finished")!)).toHaveLength(9);
  });

  test("a list with no Backlog word has no box", async () => {
    const own = NOTES.filter((each) => !each.path.endsWith("later.md")).map((each) =>
      each.path === `${CAFE}/overview.md`
        ? { ...each, properties: { ...each.properties, "statuses-not-started": ["to do"], "statuses-in-progress": ["in progress"], "statuses-done": ["finished"] } }
        : each,
    );
    await board([], own);
    expect(all("folder-board-backlog-box")).toHaveLength(0);
    expect(all("folder-board-column").map((node) => node.getAttribute("aria-label"))).toEqual(["To do, 3", "In progress, 1", "Finished, 1"]);
  });

  test("a member's board moves nothing: no drop on the box, no card picked up", async () => {
    await board(null);
    expect(all("folder-card-drag").every((node) => node.getAttribute("draggable") === "false")).toBe(true);
    const data = new Map([["application/x-context-folder-card", `${CAFE}/lease.md`]]);
    const over = drag("dragover", data);
    await act(async () => void one("folder-board-backlog-box").dispatchEvent(over));
    expect(over.defaultPrevented).toBe(false);
  });
});

/**
 * The Board with the Projects redesign on: a front note with no status, so the folder is a projects folder, and
 * three of the to-do tasks ranked (lease 1, photos 2), post not.
 */
const REDESIGN_NOTES = NOTES.map((each) => {
  if (each.path === `${CAFE}/overview.md`) return note("overview.md", {}, 1, "Café opening");
  if (each.path === `${CAFE}/lease.md`) return note("lease.md", { status: "to do", priority: "1" }, 5, "Sign the lease");
  if (each.path === `${CAFE}/photos.md`) return note("photos.md", { status: "to do", priority: "2", percent: "30" }, 9, "Take photos for the menu");
  return each;
});

describe("the board with the Projects redesign", () => {
  beforeEach(() => setProjectsRedesign(true));
  afterEach(() => {
    clearBots();
    setProjectsRedesign(null as unknown as boolean);
    projectsLook.redesign = false;
  });

  async function redesignBoard(writes: Write[], toasts: Toast[]) {
    const mounted = await mount(host(writes, { notes: REDESIGN_NOTES, files: [], toasts }), LISTING);
    await press(one("folder-view-board"));
    return mounted;
  }
  /** The priority writes of a change, as `[path, key, value]`: a rank write also stamps the note (`ranked-by`, `ranked-at`, `ranked-from`). */
  const priorities = (writes: Write[]) => writes.filter(([, key]) => key === "priority").map((write) => write.slice(0, 3));
  const part = (node: HTMLElement | undefined, testID: string) => node!.querySelector<HTMLElement>(`[data-testid="${testID}"]`)!;

  test("a card dropped on another column's header changes its status, said with its Undo", async () => {
    const writes: Write[] = [];
    const toasts: Toast[] = [];
    await redesignBoard(writes, toasts);
    await dragOnto("Take photos", part(column("In progress"), "folder-board-column-head"));
    expect(writes).toEqual([[`${CAFE}/photos.md`, "status", "in progress", undefined]]);
    expect(toasts.map((toast) => toast.message)).toEqual([`Wrote status: in progress to ${CAFE}/photos.md`]);
  });

  test("a card dropped among another non-empty column's cards is refused, with a toast, and nothing is written", async () => {
    const writes: Write[] = [];
    const toasts: Toast[] = [];
    await redesignBoard(writes, toasts);
    await dragOnto("Take photos", part(column("In progress"), "folder-board-column-cards"));
    expect(writes).toEqual([]);
    expect(toasts.map((toast) => toast.message)).toEqual(["Drop it on the column's header to move it"]);
  });

  test("a card dropped among its own column's cards only re-ranks", async () => {
    const writes: Write[] = [];
    const toasts: Toast[] = [];
    await redesignBoard(writes, toasts);
    await dragOnto("Take photos", part(column("To do"), "folder-board-column-cards"));
    // Photos is ranked 2 and lands before the column's first card, Sign the lease (ranked 1).
    expect(priorities(writes)).toEqual([
      [`${CAFE}/photos.md`, "priority", "1"],
      [`${CAFE}/lease.md`, "priority", "2"],
    ]);
  });

  test("a ranked task's panel says its rank, and Remove rank writes it away as one change", async () => {
    const writes: Write[] = [];
    const toasts: Toast[] = [];
    await redesignBoard(writes, toasts);
    await press(all("folder-card").find((node) => strip(node.textContent).includes("Take photos"))!);
    expect(strip(one("task-panel-rank").textContent)).toContain("#2");
    // Moving a rank waits under the panel's More (the approved mock shows the rank as a word).
    await press(one("task-panel-more"));
    await press(one("task-panel-rank-remove"));
    expect(priorities(writes)).toEqual([[`${CAFE}/photos.md`, "priority", null]]);
    expect(toasts).toHaveLength(1);
  });

  test("an unranked task is ranked last from its panel", async () => {
    const writes: Write[] = [];
    await redesignBoard(writes, []);
    await press(all("folder-card").find((node) => strip(node.textContent).includes("Write the opening-day post"))!);
    await press(one("task-panel-more"));
    await press(one("task-panel-rank-last"));
    expect(priorities(writes)).toEqual([[`${CAFE}/post.md`, "priority", "3"]]);
  });

  test("a percent is picked from the 0 to 100 menu in tens and written", async () => {
    const writes: Write[] = [];
    await redesignBoard(writes, []);
    await press(all("folder-card").find((node) => strip(node.textContent).includes("Sign the lease"))!);
    await press(one("task-panel-percent-button"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    await press(one("menu-item-40"));
    expect(writes.map((write) => write.slice(0, 3))).toEqual([[`${CAFE}/lease.md`, "percent", "40"]]);
  });

  test("a rank's panel says who set it and how long ago, a bot by its own name; a note never ranked says nothing", async () => {
    setBots([{ name: "Lint Bot", keys: ["Lint Bot"], src: null }]);
    const stamped = REDESIGN_NOTES.map((each) =>
      each.path === `${CAFE}/photos.md` ? note("photos.md", { status: "to do", priority: "2", "ranked-by": "Lint Bot", "ranked-at": new Date(Date.now() - DAY).toISOString(), "ranked-from": "5" }, 9, "Take photos for the menu") : each,
    );
    await mount(host([], { notes: stamped, files: [], toasts: [] }), LISTING);
    await press(one("folder-view-board"));
    await press(all("folder-card").find((node) => strip(node.textContent).includes("Take photos"))!);
    await press(one("task-panel-more"));
    expect(strip(one("task-panel-ranked-by").textContent)).toContain("Lint Bot · 1 day ago");
    await press(all("folder-card").find((node) => strip(node.textContent).includes("Sign the lease"))!);
    expect(all("task-panel-ranked-by")).toHaveLength(0);
  });

  test("Remove rank stamps the viewer as who ranked it, and ranked-from as the rank it had", async () => {
    const writes: Write[] = [];
    await mount(host(writes, { notes: REDESIGN_NOTES, files: [], toasts: [], me: ["@ada"] }), LISTING);
    await press(one("folder-view-board"));
    await press(all("folder-card").find((node) => strip(node.textContent).includes("Take photos"))!);
    await press(one("task-panel-more"));
    await press(one("task-panel-rank-remove"));
    expect(writes.map((write) => write.slice(1, 3))).toEqual([
      ["priority", null],
      ["ranked-by", "@ada"],
      ["ranked-at", expect.any(String)],
      ["ranked-from", "2"],
    ]);
  });
});

describe("a narrow project List with the redesign on", () => {
  beforeEach(() => setProjectsRedesign(true));
  afterEach(() => {
    setProjectsRedesign(null as unknown as boolean);
    projectsLook.redesign = false;
  });

  test("a row opens its panel in place of the List, and Back returns to the List", async () => {
    windowOf(600);
    await mount(host([], { notes: REDESIGN_NOTES, files: [], toasts: [] }), LISTING);
    // The List and the panel call a project by its short name, its file's name in words (the approved mock, 2026-12-06).
    const row = all("folder-row").find((node) => strip(node.textContent).includes("Photos"))!;
    await press(row);
    expect(all("projects-phone-panel")).toHaveLength(1);
    expect(strip(one("task-panel-title").textContent)).toBe("Photos");
    expect(strip(one("task-panel-rank").textContent)).toContain("#2");
    // In place of the list the panel already is the page: Back, and no Expand.
    expect(all("task-panel-expand")).toHaveLength(0);
    await press(one("task-panel-back"));
    expect(all("task-panel")).toHaveLength(0);
    expect(all("projects-phone-panel")).toHaveLength(0);
    expect(all("projects-ranked")).toHaveLength(1);
  });
});
