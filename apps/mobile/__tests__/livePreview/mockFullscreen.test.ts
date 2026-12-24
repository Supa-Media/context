/**
 * @jest-environment jsdom
 */
import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { mockHash } from "@context/shared/src/mockPins.cjs";
import type { MockHost } from "../../features/console/files/mockFrame/host";
import type { PinView } from "../../features/console/files/mockFrame/pinModel";
import { MockFrameWidget } from "../../features/console/files/mockFrame/widget";
import { forgetDeviceChoices } from "../../features/console/files/mockFrame/stage";

/**
 * A LIVE MOCK, FULL SCREEN (`mockFrame/fullscreen.ts`; Dev, 2026-12-03).
 *
 * The mock's own box is restyled to fill the whole window and lifted into the
 * browser's top layer (a popover) so no app chrome draws over it; the frame is
 * never moved, because moving an iframe reloads it. So the checks here are
 * about identity: the same iframe element, under the same parent, with the
 * same `src`, still answering the same message checks, before, during and
 * after. That the overlay really covers the rail, the + and the status bar in
 * a browser is `e2e/webkit/htmlPreview.spec.ts`'s; jsdom paints nothing.
 *
 * Sabotage record (temporary local edits, reverted; the named cases failed):
 * 1. `enter` moving the box to `document.body`: "the same frame, never moved…" fails, and so does every other case.
 * 2. `exit` without putting the scroller back: "closing returns the reader to where they were" fails.
 * 3. The Esc listener without the comment-mode check: "Esc stops commenting first…" fails.
 * 4. `fullLayout` keeping 1440 by 900 with Comment off: "full screen fills the window…" fails.
 * 5. `lift` never calling `showPopover`: "full screen is the top layer…" fails.
 */

const ORIGIN = "https://context-embed.example.workers.dev";
const PAGE = "<h1>Plans</h1>";
const host: MockHost = { origin: ORIGIN, notePath: () => "projects/app.md", read: async () => PAGE };

function pin(): PinView {
  return { id: "p3k9", number: 1, x: 0.4, y: 0.3, hash: mockHash(PAGE), author: "@nora", at: "2026-12-03T10:20:00Z", text: "Default focus?", viewport: "desktop" };
}

function mount(pins: PinView[] = [pin()]): { block: HTMLElement; scroller: HTMLElement } {
  const scroller = document.createElement("div");
  scroller.className = "cm-scroller";
  const block = new MockFrameWidget("mock", { kind: "inline", html: PAGE }, host, undefined, { embed: "inline:1", pins, canPin: true }).toDOM();
  scroller.append(block);
  document.body.append(scroller);
  return { block, scroller };
}

function press(node: Element): void {
  node.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}

function key(name: string): void {
  window.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
}

const box = (block: HTMLElement) => block.querySelector<HTMLElement>(".cm-lp-mock")!;
const isOpen = (block: HTMLElement) => box(block).classList.contains("is-fullscreen");

afterEach(() => {
  document.body.replaceChildren();
  forgetDeviceChoices();
});

describe("full screen", () => {
  test("Full screen opens the mock over a dimmed backdrop, with Close in its bar; Close shuts it", () => {
    const { block } = mount();
    const expand = block.querySelector<HTMLButtonElement>(".cm-lp-mock-expand")!;
    expect(expand.getAttribute("aria-label")).toBe("Full screen");
    expect(expand.title).toBe("Full screen");
    // Icon-only, and the last control in the header.
    expect(expand.textContent).toBe("");
    // Right of Comment, in the header, never over the mock.
    expect(expand.previousElementSibling?.className).toContain("cm-lp-mock-toggle");
    expect(block.querySelector<HTMLElement>(".cm-lp-mock-backdrop")!.hidden).toBe(true);
    press(expand);
    expect(isOpen(block)).toBe(true);
    expect(box(block).getAttribute("aria-modal")).toBe("true");
    expect(block.querySelector<HTMLElement>(".cm-lp-mock-backdrop")!.hidden).toBe(false);
    expect(expand.hidden).toBe(true);
    const close = block.querySelector<HTMLButtonElement>(".cm-lp-mock-close")!;
    expect(close.hidden).toBe(false);
    press(close);
    expect(isOpen(block)).toBe(false);
    expect(block.querySelector<HTMLElement>(".cm-lp-mock-backdrop")!.hidden).toBe(true);
  });

  test("Esc closes it, and so does a click on the backdrop", () => {
    const { block } = mount();
    press(block.querySelector(".cm-lp-mock-expand")!);
    key("Escape");
    expect(isOpen(block)).toBe(false);
    press(block.querySelector(".cm-lp-mock-expand")!);
    press(block.querySelector(".cm-lp-mock-backdrop")!);
    expect(isOpen(block)).toBe(false);
  });

  test("Esc stops commenting first, as the pill says, and closes on the next press", () => {
    const { block } = mount();
    press(block.querySelector(".cm-lp-mock-expand")!);
    press(block.querySelector(".cm-lp-mock-toggle")!);
    expect(box(block).classList.contains("is-commenting")).toBe(true);
    key("Escape");
    expect(box(block).classList.contains("is-commenting")).toBe(false);
    expect(isOpen(block)).toBe(true);
    key("Escape");
    expect(isOpen(block)).toBe(false);
  });

  test("the same frame, never moved: no reload, and the frame's messages are still checked the same way", () => {
    const { block } = mount();
    press(block.querySelector(".cm-lp-mock-run")!);
    const iframe = block.querySelector("iframe")!;
    const parent = iframe.parentElement;
    const src = iframe.getAttribute("src");
    const post = jest.spyOn(iframe.contentWindow!, "postMessage").mockImplementation(() => undefined);
    press(block.querySelector(".cm-lp-mock-expand")!);
    expect(block.querySelector("iframe")).toBe(iframe);
    expect(iframe.parentElement).toBe(parent);
    expect(iframe.getAttribute("src")).toBe(src);
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts");
    expect(box(block).parentElement).toBe(block);
    // The shell's ready, from the frame's own window with the opaque origin, is answered once; a stranger's is not.
    window.dispatchEvent(new MessageEvent("message", { data: { v: 1, type: "context-embed:ready" }, origin: "https://evil.test", source: iframe.contentWindow }));
    expect(post).not.toHaveBeenCalled();
    window.dispatchEvent(new MessageEvent("message", { data: { v: 1, type: "context-embed:ready" }, origin: "null", source: iframe.contentWindow }));
    expect(post).toHaveBeenCalledTimes(1);
    press(block.querySelector(".cm-lp-mock-close")!);
    expect(block.querySelector("iframe")).toBe(iframe);
    expect(iframe.parentElement).toBe(parent);
  });

  test("pins and comment mode work full screen, and the composer comes with the mock", () => {
    const { block } = mount();
    press(block.querySelector(".cm-lp-mock-expand")!);
    const list = block.querySelector<HTMLElement>(".cm-lp-pin-list")!;
    // In the panel, which is in the box, beside the mock.
    const panel = list.closest<HTMLElement>(".cm-lp-mock-panel")!;
    expect(panel.parentElement).toBe(box(block));
    // `Comment 1` on the button, `Comments 1` on the panel, and the next pin's number in its foot.
    expect(block.querySelector(".cm-lp-mock-toggle .cm-lp-mock-count")!.textContent).toBe("1");
    expect(panel.querySelector(".cm-lp-mock-panel-count")!.textContent).toBe("1");
    expect(panel.querySelector(".cm-lp-mock-panel-foot")!.textContent).toBe("Click the mock to add pin 2.");
    press(block.querySelector('[data-row="p3k9"]')!);
    expect(block.querySelector<HTMLElement>(".cm-lp-mock-pins")!.hidden).toBe(false);
    expect(block.querySelector('[data-pin="p3k9"]')!.classList.contains("is-selected")).toBe(true);
    const overlay = block.querySelector<HTMLElement>(".cm-lp-mock-pins")!;
    overlay.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200, x: 0, y: 0, toJSON: () => ({}) });
    overlay.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 200, clientY: 100 }));
    expect(overlay.querySelector<HTMLElement>(".cm-lp-pin.is-draft")!.style.left).toBe("50%");
    expect(box(block).querySelector(".cm-lp-pin-draft textarea")).not.toBeNull();
    // Back in the note, the list is back under the frame.
    key("Escape");
    key("Escape");
    expect(block.querySelector(".cm-lp-pin-list")!.parentElement).toBe(block);
  });

  test("Close always closes, keeping Comment mode as it was; the phone's sheet lowers to a peek and back", () => {
    const { block } = mount();
    press(block.querySelector(".cm-lp-mock-expand")!);
    press(block.querySelector(".cm-lp-mock-toggle")!);
    const panel = block.querySelector<HTMLElement>(".cm-lp-mock-panel")!;
    press(panel.querySelector(".cm-lp-mock-grab")!);
    expect(panel.classList.contains("is-peek")).toBe(true);
    press(panel.querySelector(".cm-lp-mock-grab")!);
    expect(panel.classList.contains("is-peek")).toBe(false);
    press(block.querySelector(".cm-lp-mock-close")!);
    expect(isOpen(block)).toBe(false);
    expect(box(block).classList.contains("is-commenting")).toBe(true);
  });

  test("full screen fills the window: Desktop edge to edge, and exactly 1440 by 900 while pinning, so a pin lands where it was dropped", () => {
    const { block } = mount();
    const body = block.querySelector<HTMLElement>(".cm-lp-mock-body")!;
    const screen = block.querySelector<HTMLElement>(".cm-lp-mock-screen")!;
    const overlay = block.querySelector<HTMLElement>(".cm-lp-mock-pins")!;
    const iframe = block.querySelector("iframe")!;
    const src = iframe.getAttribute("src");
    const rect = (width: number, height: number) => () => ({ left: 0, top: 0, width, height, right: width, bottom: height, x: 0, y: 0, toJSON: () => ({}) });
    // The stage under the bar of a 1920 by 1080 window.
    body.getBoundingClientRect = rect(1920, 1036);
    press(block.querySelector(".cm-lp-mock-expand")!);
    // Comment off: 1440 wide scaled to the window's width, as tall as the window then allows: nothing blank, nothing cut.
    expect([screen.style.width, screen.style.height, screen.style.transform, screen.style.left, screen.style.top]).toEqual(["1440px", "777px", "scale(1.333)", "0px", "0px"]);
    press(block.querySelector(".cm-lp-mock-toggle")!);
    // Comment on: exactly the 1440 by 900 a pin is a fraction of, as large as fits, centred; the overlay over exactly it.
    expect([screen.style.width, screen.style.height, screen.style.transform]).toEqual(["1440px", "900px", "scale(1.151)"]);
    expect(overlay.style.width).toBe(`${1440 * 1.151}px`);
    expect(overlay.style.height).toBe(`${900 * 1.151}px`);
    expect(overlay.style.left).toBe(screen.style.left);
    const pinned = overlay.querySelector<HTMLElement>('[data-pin="p3k9"]')!;
    expect([pinned.style.left, pinned.style.top]).toEqual(["40%", "30%"]);
    // A click maps back through the scale: at 40%, 30% of the scaled viewport it is 0.4, 0.3 of the page.
    overlay.getBoundingClientRect = rect(1440, 900);
    overlay.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 576, clientY: 270 }));
    const draft = overlay.querySelector<HTMLElement>(".cm-lp-pin.is-draft")!;
    expect([draft.style.left, draft.style.top]).toEqual(["40%", "30%"]);
    // Off again: edge to edge; on, off and on, the frame is never reloaded.
    press(block.querySelector(".cm-lp-mock-toggle")!);
    expect(screen.style.height).toBe("777px");
    expect(block.querySelector("iframe")).toBe(iframe);
    expect(iframe.getAttribute("src")).toBe(src);
    // Closing lays it out in the note again.
    press(block.querySelector(".cm-lp-mock-close")!);
    expect(screen.style.transform).not.toBe("scale(1.333)");
  });

  test("Mobile full screen is the phone, centred on a dark backdrop, and the switch works there", () => {
    const { block } = mount();
    const body = block.querySelector<HTMLElement>(".cm-lp-mock-body")!;
    body.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1920, height: 1036, right: 1920, bottom: 1036, x: 0, y: 0, toJSON: () => ({}) });
    const iframe = block.querySelector("iframe")!;
    press(block.querySelector(".cm-lp-mock-expand")!);
    press(block.querySelector('.cm-lp-mock-device[data-device="mobile"]')!);
    expect(isOpen(block)).toBe(true);
    const screen = block.querySelector<HTMLElement>(".cm-lp-mock-screen")!;
    expect([screen.style.width, screen.style.height]).toEqual(["390px", "844px"]);
    const scale = Number(/scale\(([0-9.]+)\)/.exec(screen.style.transform)![1]);
    expect(scale).toBeLessThanOrEqual(1);
    // Centred: the screen's middle is the window's.
    expect(Number.parseFloat(screen.style.left) + (390 * scale) / 2).toBeCloseTo(960, 0);
    expect(block.querySelector(".cm-lp-mock-phone")).not.toBeNull();
    expect(block.querySelector("iframe")).toBe(iframe);
  });

  test("full screen is the top layer where the browser has it: shown as a popover, hidden on close, never moved", () => {
    const { block } = mount();
    const shown = jest.fn();
    const hidden = jest.fn();
    Object.assign(box(block), { showPopover: shown, hidePopover: hidden });
    press(block.querySelector(".cm-lp-mock-expand")!);
    expect(box(block).getAttribute("popover")).toBe("manual");
    expect(shown).toHaveBeenCalledTimes(1);
    expect(box(block).parentElement).toBe(block);
    press(block.querySelector(".cm-lp-mock-close")!);
    expect(hidden).toHaveBeenCalledTimes(1);
    expect(box(block).hasAttribute("popover")).toBe(false);
  });

  test("closing returns the reader to where they were, and the note below never moved", () => {
    const { block, scroller } = mount();
    scroller.scrollTop = 420;
    block.getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 700, right: 600, bottom: 700, x: 0, y: 0, toJSON: () => ({}) });
    press(block.querySelector(".cm-lp-mock-expand")!);
    // The mock's place is held at its height while it is out.
    expect(block.style.height).toBe("700px");
    scroller.scrollTop = 0;
    press(block.querySelector(".cm-lp-mock-close")!);
    expect(scroller.scrollTop).toBe(420);
    expect(block.style.height).toBe("");
  });
});
