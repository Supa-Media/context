/**
 * @jest-environment jsdom
 */
import { afterEach, describe, expect, test } from "@jest/globals";
import { EditorState, StateField } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { ensureSyntaxTree } from "@codemirror/language";
import { htmlFences } from "@context/shared/src/htmlMocks.cjs";
import { addPin, mockHash, parsePins } from "@context/shared/src/mockPins.cjs";
import { decorationsFor, markdownLanguage } from "../../features/console/files/livePreview";
import { htmlPreviews } from "../../features/console/files/livePreview/htmlPreview";
import { comments } from "../../features/console/files/comments/extension";
import { mockHost, type MockHost } from "../../features/console/files/mockFrame/host";
import { isStale, pinPoint, pinViews, type PinView } from "../../features/console/files/mockFrame/pinModel";
import { MockFrameWidget } from "../../features/console/files/mockFrame/widget";

/**
 * PINNED COMMENTS ON A LIVE MOCK (part 3b; `mockFrame/pins.ts`).
 *
 * The overlay is outside the frame: in comment mode a click lands on it and
 * drops a pin, never reaching the mock or the editor; with comment mode off it
 * is not drawn, so the mock takes its own clicks. A pin is written into the
 * note's comments block by the shared format, with the page's hash, and a pin
 * whose page changed is drawn amber with "Mock changed".
 *
 * Sabotage record (temporary local edits, reverted; the named cases failed):
 * 1. The overlay's click handler without `stopPropagation`: "in comment mode a click drops a pin…" fails.
 * 2. `render` leaving the overlay drawn with comment mode off: "with comment mode off the overlay is not drawn…" fails.
 * 3. `isStale` always false: "a pin whose page changed is amber…" fails.
 */

const ORIGIN = "https://context-embed.example.workers.dev";
const PAGE = "<h1>Plans</h1><button>Choose Team</button>";

const host = (read: MockHost["read"] = async () => PAGE): MockHost => ({ origin: ORIGIN, notePath: () => "projects/checkout.md", read });

function pin(overrides: Partial<PinView> = {}): PinView {
  return { id: "p3k9", number: 1, x: 0.4, y: 0.3, hash: mockHash(PAGE), author: "@seyi", at: "2026-12-03T10:20:00Z", text: "Default focus?", viewport: "desktop", ...overrides };
}

function mount(widget: MockFrameWidget): HTMLElement {
  const scroller = document.createElement("div");
  scroller.className = "cm-scroller";
  const block = widget.toDOM();
  scroller.append(block);
  document.body.append(scroller);
  return block;
}

function inline(pins: PinView[], canPin = true): MockFrameWidget {
  return new MockFrameWidget("mock", { kind: "inline", html: PAGE }, host(), undefined, { embed: "inline:1", pins, canPin });
}

function click(target: Element, at: { x: number; y: number } = { x: 0, y: 0 }): MouseEvent {
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y });
  target.dispatchEvent(event);
  return event;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("the format, as the app reads it", () => {
  test("a pin round-trips: written by the shared format, read back as the app's pin", () => {
    const note = "# Checkout\n\n![[checkout.html]]\n";
    const added = addPin(note, { embed: "checkout.html", x: 0.25, y: 0.75, hash: mockHash(PAGE), author: "@seyi", body: "Default focus?", at: "2026-12-03T10:20:00Z", id: "p3k9" });
    const text = note + added.changes![0]!.insert;
    expect(pinViews(text, "checkout.html")).toEqual([pin({ x: 0.25, y: 0.75 })]);
    expect(pinViews(text, "other.html")).toEqual([]);
    // A resolved pin leaves the frame and the list, as a resolved thread leaves the margin.
    const resolved = text.replace(/\n```\n$/, "\n- 2026-12-03T11:00:00Z @seyi resolved\n```\n");
    expect(parsePins(resolved)).toHaveLength(1);
    expect(pinViews(resolved, "checkout.html")).toEqual([]);
  });

  test("an inline fence's page is hashed the way the gateway hashes it, so a pin an agent made is not drawn as changed", () => {
    const doc = `# A\n\n\`\`\`html-preview\n${PAGE}\n  <p>two</p>\n\`\`\`\n`;
    const state = EditorState.create({ doc, extensions: [markdownLanguage()] });
    ensureSyntaxTree(state, state.doc.length, 10_000);
    const [preview] = htmlPreviews(state.update({}).state, 0);
    expect(preview!.html).toBe(htmlFences(doc)[0]!.body);
  });

  test("a click becomes fractions of the frame, kept on the frame", () => {
    expect(pinPoint(150, 75, { left: 100, top: 50, width: 200, height: 100 })).toEqual({ x: 0.25, y: 0.25 });
    expect(pinPoint(0, 999, { left: 100, top: 50, width: 200, height: 100 })).toEqual({ x: 0, y: 1 });
    expect(isStale(pin(), null)).toBe(false);
    expect(isStale(pin(), mockHash(PAGE))).toBe(false);
    expect(isStale(pin(), mockHash(`${PAGE}<p>new</p>`))).toBe(true);
  });
});

describe("comment mode", () => {
  test("with comment mode off the overlay is not drawn, so the mock takes its clicks; pins are hidden and the list stays", () => {
    const block = mount(inline([pin()]));
    const overlay = block.querySelector<HTMLElement>(".cm-lp-mock-pins")!;
    expect(overlay.hidden).toBe(true);
    expect(block.querySelector(".cm-lp-mock")!.classList.contains("is-commenting")).toBe(false);
    expect(block.querySelectorAll(".cm-lp-pin-row")).toHaveLength(1);
    // The overlay sits beside the frame's body, never inside the frame or over the header.
    expect(overlay.parentElement!.className).toBe("cm-lp-mock-stage");
    expect(block.querySelector(".cm-lp-mock-body")!.contains(overlay)).toBe(false);
  });

  test("in comment mode a click drops a pin on the overlay and goes no further: not to the mock, not to the editor", () => {
    const block = mount(inline([]));
    const toggle = block.querySelector<HTMLButtonElement>(".cm-lp-mock-toggle")!;
    // "Comment" and its key; the count beside it is drawn only full screen (mockFullscreen.test.ts).
    expect(toggle.querySelector("span")!.textContent).toBe("Comment");
    expect(toggle.querySelector("kbd")!.textContent).toBe("C");
    click(toggle);
    const overlay = block.querySelector<HTMLElement>(".cm-lp-mock-pins")!;
    expect(overlay.hidden).toBe(false);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(overlay.textContent).toContain("Click to pin a comment · Esc to stop");
    let reached = 0;
    block.addEventListener("click", () => (reached += 1));
    overlay.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200, x: 0, y: 0, toJSON: () => ({}) });
    const event = click(overlay, { x: 100, y: 50 });
    expect(reached).toBe(0);
    expect(event.defaultPrevented).toBe(true);
    const draft = overlay.querySelector<HTMLElement>(".cm-lp-pin.is-draft")!;
    expect([draft.style.left, draft.style.top, draft.textContent]).toEqual(["25%", "25%", "1"]);
    expect(block.querySelector(".cm-lp-pin-draft textarea")).not.toBeNull();
    // Esc stops comment mode and drops the unsent pin.
    block.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(overlay.hidden).toBe(true);
    expect(overlay.querySelector(".is-draft")).toBeNull();
  });

  test("C toggles comment mode from the mock, but never while typing", () => {
    const block = mount(inline([]));
    block.dispatchEvent(new KeyboardEvent("keydown", { key: "c", bubbles: true }));
    expect(block.querySelector<HTMLElement>(".cm-lp-mock-pins")!.hidden).toBe(false);
    const field = document.createElement("textarea");
    block.append(field);
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "c", bubbles: true }));
    expect(block.querySelector<HTMLElement>(".cm-lp-mock-pins")!.hidden).toBe(false);
  });

  test("a viewer who cannot comment gets no Comment button, and still sees the pins listed", () => {
    const block = mount(inline([pin()], false));
    expect(block.querySelector(".cm-lp-mock-toggle")).toBeNull();
    expect(block.querySelectorAll(".cm-lp-pin-row")).toHaveLength(1);
  });

  test("tapping a row turns comment mode on and highlights its pin; tapping a pin highlights its row", () => {
    const block = mount(inline([pin(), pin({ id: "r5t6", number: 2, x: 0.9, y: 0.1, text: "Price" })]));
    click(block.querySelector('[data-row="r5t6"]')!);
    expect(block.querySelector<HTMLElement>(".cm-lp-mock-pins")!.hidden).toBe(false);
    expect(block.querySelector('[data-pin="r5t6"]')!.classList.contains("is-selected")).toBe(true);
    expect(block.querySelector('[data-row="r5t6"]')!.classList.contains("is-selected")).toBe(true);
    click(block.querySelector('[data-pin="p3k9"]')!);
    expect(block.querySelector('[data-row="p3k9"]')!.classList.contains("is-selected")).toBe(true);
    expect(block.querySelector('[data-row="r5t6"]')!.classList.contains("is-selected")).toBe(false);
    expect(block.querySelector('[data-pin="p3k9"]')!.classList.contains("is-selected")).toBe(true);
  });

  test("a pin whose page changed is amber, in the frame and in its badge, with Mock changed and a sketch of where it was", () => {
    const block = mount(inline([pin({ hash: mockHash("<h1>an older page</h1>") }), pin({ id: "r5t6", number: 2 })]));
    click(block.querySelector(".cm-lp-mock-toggle")!);
    expect(block.querySelector('[data-pin="p3k9"]')!.classList.contains("is-stale")).toBe(true);
    expect(block.querySelector('[data-pin="r5t6"]')!.classList.contains("is-stale")).toBe(false);
    const row = block.querySelector('[data-row="p3k9"]')!;
    expect(row.querySelector(".cm-lp-pin-badge")!.classList.contains("is-stale")).toBe(true);
    expect(row.querySelector(".cm-lp-pin-pill")!.textContent).toBe("Mock changed");
    expect(row.querySelector<HTMLElement>(".cm-lp-pin-still-dot")!.style.left).toBe("40%");
    expect(block.querySelector('[data-row="r5t6"] .cm-lp-pin-pill')).toBeNull();
  });
});

describe("pins are the device's", () => {
  test("a pin shows only on the device it was made on: Desktop's on Desktop, Mobile's after the switch", () => {
    const desk = pin();
    const phone = pin({ id: "m0b1", number: 2, x: 0.5, y: 0.8, viewport: "mobile" });
    const block = mount(inline([desk, phone]));
    click(block.querySelector(".cm-lp-mock-toggle")!);
    const overlay = block.querySelector<HTMLElement>(".cm-lp-mock-pins")!;
    const drawn = () => [...overlay.querySelectorAll<HTMLElement>(".cm-lp-pin")].map((node) => node.dataset.pin);
    const listed = () => [...block.querySelectorAll<HTMLElement>(".cm-lp-pin-row")].map((node) => node.dataset.row);
    expect(drawn()).toEqual(["p3k9"]);
    expect(listed()).toEqual(["p3k9"]);
    const mobile = block.querySelector<HTMLButtonElement>('.cm-lp-mock-device[data-device="mobile"]')!;
    click(mobile);
    expect(mobile.getAttribute("aria-selected")).toBe("true");
    expect(drawn()).toEqual(["m0b1"]);
    expect(listed()).toEqual(["m0b1"]);
    // Numbers stay those of creation, across devices.
    expect(overlay.querySelector('[data-pin="m0b1"]')!.textContent).toBe("2");
  });

  test("a pin without a device was made on Desktop (every pin before devices)", () => {
    const old: Record<string, unknown> = { ...pin() };
    delete old.viewport;
    const block = mount(new MockFrameWidget("mock", { kind: "inline", html: PAGE }, host(), undefined, { embed: "inline:1", pins: [old as unknown as PinView], canPin: true }, "mobile"));
    expect(block.querySelectorAll(".cm-lp-pin-row")).toHaveLength(0);
    click(block.querySelector('.cm-lp-mock-device[data-device="desktop"]')!);
    expect(block.querySelectorAll(".cm-lp-pin-row")).toHaveLength(1);
  });

  test("a draft is dropped when the device changes: it pointed at the other page", () => {
    const block = mount(inline([]));
    click(block.querySelector(".cm-lp-mock-toggle")!);
    const overlay = block.querySelector<HTMLElement>(".cm-lp-mock-pins")!;
    overlay.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200, x: 0, y: 0, toJSON: () => ({}) });
    click(overlay, { x: 100, y: 50 });
    expect(overlay.querySelector(".is-draft")).not.toBeNull();
    click(block.querySelector('.cm-lp-mock-device[data-device="mobile"]')!);
    expect(overlay.querySelector(".is-draft")).toBeNull();
  });
});

describe("in the editor", () => {
  function editor(doc: string): EditorView {
    const decorations = StateField.define({
      create: (state) => decorationsFor(state),
      update: (_value, tr) => decorationsFor(tr.state),
      provide: (field) => EditorView.decorations.from(field),
    });
    const state = EditorState.create({ doc, extensions: [markdownLanguage(), mockHost.of(host()), comments({ author: () => "@seyi" }), decorations] });
    ensureSyntaxTree(state, state.doc.length, 10_000);
    const parent = document.createElement("div");
    document.body.append(parent);
    return new EditorView({ state, parent });
  }

  test("a pin sent from the list is written into the note's comments block, and drawn without reloading the mock", async () => {
    const doc = `# Checkout\n\n\`\`\`html-preview\n${PAGE}\n\`\`\`\n\nAfter.\n`;
    const view = editor(doc);
    view.dispatch({});
    const block = view.dom.querySelector<HTMLElement>(".cm-lp-mock-block")!;
    const iframe = block.querySelector("iframe");
    expect(iframe).not.toBeNull();
    click(block.querySelector(".cm-lp-mock-toggle")!);
    const overlay = block.querySelector<HTMLElement>(".cm-lp-mock-pins")!;
    overlay.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200, x: 0, y: 0, toJSON: () => ({}) });
    click(overlay, { x: 300, y: 100 });
    const input = block.querySelector<HTMLTextAreaElement>(".cm-lp-pin-draft textarea")!;
    input.value = "Make this the default focus.";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    const [written] = parsePins(view.state.doc.toString());
    expect(written).toMatchObject({ embed: "inline:1", x: 0.75, y: 0.5, hash: mockHash(PAGE) });
    expect(written!.thread.events[0]).toMatchObject({ author: "@seyi", text: "Make this the default focus." });
    // Drawn in place: the same block and the same frame, now with pin 1 in the frame and in the list.
    const after = view.dom.querySelector<HTMLElement>(".cm-lp-mock-block")!;
    expect(after).toBe(block);
    expect(after.querySelector("iframe")).toBe(iframe);
    expect(after.querySelector(".cm-lp-pin-row .cm-lp-pin-badge")!.textContent).toBe("1");
    expect(after.querySelector(".cm-lp-pin-draft")).toBeNull();
    view.destroy();
  });

  test("a fence that says mobile is drawn on the phone, and a pin made there records it", () => {
    const doc = `# Checkout\n\n\`\`\`html-preview mobile\n${PAGE}\n\`\`\`\n\nAfter.\n`;
    const view = editor(doc);
    view.dispatch({});
    const block = view.dom.querySelector<HTMLElement>(".cm-lp-mock-block")!;
    expect(block.querySelector('.cm-lp-mock-device[data-device="mobile"]')!.getAttribute("aria-selected")).toBe("true");
    click(block.querySelector(".cm-lp-mock-toggle")!);
    const overlay = block.querySelector<HTMLElement>(".cm-lp-mock-pins")!;
    overlay.getBoundingClientRect = () => ({ left: 0, top: 0, width: 390, height: 844, right: 390, bottom: 844, x: 0, y: 0, toJSON: () => ({}) });
    click(overlay, { x: 195, y: 211 });
    const input = block.querySelector<HTMLTextAreaElement>(".cm-lp-pin-draft textarea")!;
    input.value = "Thumb reach";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    const [written] = parsePins(view.state.doc.toString());
    expect(written).toMatchObject({ embed: "inline:1", x: 0.5, y: 0.25, viewport: "mobile" });
    expect(view.state.doc.toString()).toContain(" mobile\n- ");
    view.destroy();
  });
});
