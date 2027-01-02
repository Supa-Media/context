/**
 * @jest-environment jsdom
 */

/**
 * The page's columns under a drag (SUPA-290): the chat list wider, narrower and down to faces, the thread and the
 * details beside it, and the widths still there next time. The pointer goes through react-native-web's own responder
 * system, because a drag that breaks part-way breaks there.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { fakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { fakePorts } from "../../../../packages/mail/screens/app/fake/ports";
import { MailApp } from "../../../../packages/mail/screens/app/MailApp";
import { dragColumn, FACES_WIDTH, fitColumns, readColumns, RESTING } from "../../../../packages/mail/screens/app/parts/columns";
import { ThemeProvider } from "../../features/design/theme";
import { pointerOn } from "../appFrameRender/fixtures";

describe("the widths", () => {
  test("the open thread keeps its room in every window that shows one, whatever was asked for", () => {
    const greedy = { list: 460, faces: false, topics: 5000, side: 520 };
    for (let page = 900; page <= 2400; page += 50) {
      for (const asked of [greedy, { ...greedy, faces: true }, RESTING]) {
        const { list, topics, side } = fitColumns(asked, page, true);
        expect(page - list - topics).toBeGreaterThanOrEqual(360);
        expect(page - list - side).toBeGreaterThanOrEqual(320);
      }
    }
  });
  test("a narrow window squeezes a column and does not forget its width", () => {
    const asked = dragColumn(RESTING, "list", 440);
    expect(fitColumns(asked, 900, true).list).toBe(300);
    expect(fitColumns(asked, 1400, true).list).toBe(440);
  });
  test("what was kept is read back within bounds, and anything else is the resting widths", () => {
    for (const bad of [null, undefined, "", "{", "7", "null", '{"list":"wide","side":null}']) expect(readColumns(bad)).toEqual(RESTING);
    expect(readColumns('{"list":9000,"side":1,"topics":500,"faces":true}')).toEqual({ list: 460, side: 260, topics: 500, faces: true });
  });
});

describe("dragging", () => {
  let root: Root;
  let host: HTMLElement;
  const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const starting = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid^="${id}"]`)];
  const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 5))));
  const press = async (node: HTMLElement | null | undefined) => {
    await act(async () => void node!.click());
    await settle();
  };
  const drawn = (column: string) => Number(find(`agent-mail-edge-${column}`)!.getAttribute("aria-valuenow"));
  const drag = async (column: string, by: number) => {
    const pointer = pointerOn(find(`agent-mail-edge-${column}`)!);
    pointer.down(500);
    for (let i = 1; i <= 10; i += 1) pointer.move(500 + (by * i) / 10);
    pointer.up(500 + by);
    await settle();
  };
  const key = (column: string, name: string) => act(async () => void find(`agent-mail-edge-${column}`)!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));
  const named = (words: string) => starting("agent-mail-chat-").find((each) => each.getAttribute("aria-label")?.startsWith(words));

  async function show(width = 1400) {
    Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
    Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 900 });
    act(() => void window.dispatchEvent(new Event("resize")));
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const ports = fakePorts(fakeMail(), { Tex: () => null });
    await act(async () => root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports, onBack: () => {} }))));
    await settle();
  }
  const close = () => {
    act(() => root.unmount());
    host.remove();
  };
  beforeEach(() => localStorage.clear());
  afterEach(close);

  test("the chat list follows the pointer both ways, and stops at its widest", async () => {
    await show();
    await drag("list", 90);
    expect(drawn("list")).toBe(390);
    await drag("list", -130);
    expect(drawn("list")).toBe(260);
    await drag("list", 900);
    expect(drawn("list")).toBe(460);
    expect(document.body.style.userSelect).toBe("");
  });
  test("dragged narrow it is faces: names go, and every chat, its mark and every key is still there to press", async () => {
    await show();
    const chats = starting("agent-mail-chat-").length;
    await drag("list", -200);
    expect(drawn("list")).toBe(FACES_WIDTH);
    expect(find("agent-mail-rows")!.textContent).not.toContain("Marlow");
    expect(starting("agent-mail-chat-").filter((each) => each.hasAttribute("aria-label"))).toHaveLength(chats);
    expect(named("Marlow")!.parentElement!.getAttribute("title")).toContain("Marlow");
    expect(starting("agent-mail-chat-").some((each) => each.getAttribute("aria-label")?.includes("Waiting on you"))).toBe(true);
    for (const id of ["back", "tex", "asks", "find", "new"]) expect(find(`agent-mail-${id}`)).not.toBeNull();
    await press(named("Marlow"));
    expect(find("agent-mail-topics")!.textContent).toContain("Winch parts");
  });
  test("searching from the faces gives the list its width, and closing search gives the faces back", async () => {
    await show();
    await drag("list", 60);
    await drag("list", -300);
    await press(find("agent-mail-find"));
    expect(find("agent-mail-q")).not.toBeNull();
    expect(drawn("list")).toBe(360);
    await act(async () => void find("agent-mail-q")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await settle();
    expect(drawn("list")).toBe(FACES_WIDTH);
  });
  test("a drag out of the faces brings the names back", async () => {
    await show();
    await drag("list", -200);
    await drag("list", 200);
    expect(drawn("list")).toBe(272);
    expect(find("agent-mail-rows")!.textContent).toContain("Marlow");
  });
  test("the open thread and the details panel are dragged by their own edges", async () => {
    await show();
    await press(named("Marlow"));
    await press(find("agent-mail-who"));
    await drag("side", -100);
    expect(drawn("side")).toBe(400);
    await press(find("agent-mail-who"));
    // A chat's topic has the middle whole; a thread sits beside a list only from Asks.
    await press(find("agent-mail-asks"));
    await press(starting("agent-mail-ask-")[0]);
    await drag("topics", 80);
    expect(drawn("topics")).toBe(420);
  });
  test("the widths are still there next time", async () => {
    await show();
    await drag("list", 70);
    close();
    await show();
    expect(drawn("list")).toBe(370);
    await drag("list", -400);
    close();
    await show();
    expect(drawn("list")).toBe(FACES_WIDTH);
  });
  test("the arrow keys do what the drag does, down to faces and back", async () => {
    await show();
    await key("list", "ArrowRight");
    expect(drawn("list")).toBe(324);
    for (let i = 0; i < 6; i += 1) await key("list", "ArrowLeft");
    expect(drawn("list")).toBe(FACES_WIDTH);
    await key("list", "ArrowRight");
    expect(drawn("list")).toBe(220);
  });
  test("a phone has no edges to drag, and never the faces alone", async () => {
    localStorage.setItem("context.mail-columns.v1", '{"list":300,"faces":true}');
    await show(430);
    expect(starting("agent-mail-edge-")).toHaveLength(0);
    expect(find("agent-mail-rows")!.textContent).toContain("Marlow");
  });
});
