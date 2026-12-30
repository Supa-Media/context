/**
 * @jest-environment jsdom
 */
import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { EditorState, StateField } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { decorationsFor, livePreviewStyles, markdownLanguage } from "../../features/console/files/livePreview";
import { FRAME_PATH } from "../../features/console/files/mockFrame/bridge";
import { mockHost, type MockHost } from "../../features/console/files/mockFrame/host";
import { forgetDeviceChoices } from "../../features/console/files/mockFrame/stage";
import { MockFrameWidget, type MockSource } from "../../features/console/files/mockFrame/widget";
import { parsed } from "./fixtures";

/**
 * A MOCK STARTS STILL AND RUNS ONLY BY RUN
 * (`docs/decisions/app-and-console/live-mocks.md`, "A mock runs only when the reader presses Run").
 *
 * jsdom enforces no sandbox, so these are about which frame is made and when.
 * That nothing runs before the press is a browser's to show:
 * `e2e/webkit/mockRun.spec.ts`.
 */

const ORIGIN = "https://context-embed.example.workers.dev";
/** The product's words (Steve Jobs, 2026-12-24), written out so a change to them is a choice. */
const BESIDE_RUN = "Once it runs, this mock can send out what's in it and anything you type. It may look blank until you run it.";
const PAGE = "<b>page</b><script>1</script>";
const hostWith = (read: MockHost["read"] = async () => null): MockHost => ({ origin: ORIGIN, notePath: () => "projects/a.md", read });
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

function mount(source: MockSource = { kind: "inline", html: PAGE }, host = hostWith(), height?: number): HTMLElement {
  const block = new MockFrameWidget("mock", source, host, height).toDOM();
  document.body.append(block);
  return block;
}

const frames = (block: HTMLElement) => [...block.querySelectorAll("iframe")];
const run = (block: HTMLElement) => block.querySelector<HTMLButtonElement>(".cm-lp-mock-run");
const word = (block: HTMLElement) => block.querySelector(".cm-lp-mock-state")!.textContent;

function expectStill(block: HTMLElement, html = "<b>page</b>"): void {
  const [frame, ...rest] = frames(block);
  expect(rest).toEqual([]);
  expect(frame.getAttribute("sandbox")).toBe("");
  expect(frame.hasAttribute("src")).toBe(false);
  expect(frame.getAttribute("srcdoc")).toContain(html);
  expect(frame.getAttribute("srcdoc")).not.toContain("<script");
  expect(frame.hasAttribute("inert")).toBe(true);
  expect(word(block)).toBe("Still");
  // Run and what it allows are side by side.
  expect(run(block)!.nextElementSibling!.textContent).toBe(BESIDE_RUN);
}

function expectRunning(block: HTMLElement): void {
  const [frame, ...rest] = frames(block);
  expect(rest).toEqual([]);
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
  expect(frame.getAttribute("src")).toBe(`${ORIGIN}${FRAME_PATH}`);
  expect(word(block)).toBe("Live");
  expect(run(block)).toBeNull();
}

afterEach(() => {
  jest.useRealTimers();
  document.body.replaceChildren();
  forgetDeviceChoices();
});

describe("a mock that is not from email", () => {
  test("a fence, a chart with a height and a file all start still, and Run starts each", async () => {
    const all = [mount(), mount(undefined, undefined, 202), mount({ kind: "file", path: "x.html" }, hostWith(async () => PAGE))];
    await settled();
    for (const block of all) {
      expectStill(block);
      run(block)!.click();
      expectRunning(block);
    }
  });

  test("the header's state is a drawn icon and plain words, never a coloured dot", () => {
    const block = mount();
    const state = block.querySelector<HTMLElement>(".cm-lp-mock-state")!;
    expect(state.textContent).toBe("Still");
    expect(state.dataset.state).toBe("still");
    expect(state.querySelector(".cm-lp-mock-state-mark svg")).not.toBeNull();
    run(block)!.click();
    expect(state.textContent).toBe("Live");
    expect(state.dataset.state).toBe("live");
    expect(state.querySelector(".cm-lp-mock-state-mark svg")).not.toBeNull();
    expect(livePreviewStyles).not.toContain(".cm-lp-mock-state::before");
  });

  test("nothing but Run starts it: not a click on the page, the device switch, Full screen, or time", () => {
    jest.useFakeTimers();
    const block = mount();
    for (const at of [".cm-lp-mock-body", ".cm-lp-mock-screen", '[data-device="mobile"]', ".cm-lp-mock-expand", ".cm-lp-mock-close", ".cm-lp-mock-run-text"]) {
      block.querySelector<HTMLElement>(at)!.click();
      expectStill(block);
    }
    window.dispatchEvent(new MessageEvent("message", { data: { v: 1, type: "context-embed:ready" }, origin: "null", source: frames(block)[0].contentWindow }));
    jest.advanceTimersByTime(60_000);
    expectStill(block);
  });

  test("a press on the picture or the bar never moves the caret, and a running mock's place is left alone", () => {
    const block = mount();
    const pressed = (at: string) => !block.querySelector(at)!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    for (const at of [".cm-lp-mock-body", ".cm-lp-mock-screen", ".cm-lp-mock-run-bar", ".cm-lp-mock-run-text", ".cm-lp-mock-run"]) expect(pressed(at)).toBe(true);
    expect(pressed(".cm-lp-mock-head")).toBe(false);
    run(block)!.click();
    expect(pressed(".cm-lp-mock-body")).toBe(false);
  });

  test("Run is described by its warning, each mock by its own", () => {
    const ids = [mount(), mount()].map((block) => {
      const id = run(block)!.getAttribute("aria-describedby")!;
      expect(block.querySelector(`#${id}`)!.textContent).toBe(BESIDE_RUN);
      return id;
    });
    expect(new Set(ids).size).toBe(2);
  });

  test("a press is for the one mock, drawn once: another, or the same drawn again, starts still", () => {
    const first = mount();
    const second = mount();
    run(first)!.click();
    expectRunning(first);
    expectStill(second);
    expectStill(mount());
  });

  test("Run starts the page the reader was looking at, not a newer copy of the file", async () => {
    const asked: string[] = [];
    const block = mount({ kind: "file", path: "x.html" }, hostWith(async (path) => (asked.push(path), asked.length === 1 ? PAGE : "<b>newer</b>")));
    await settled();
    run(block)!.click();
    await settled();
    expect(asked).toEqual(["x.html"]);
    const post = jest.spyOn(frames(block)[0].contentWindow!, "postMessage").mockImplementation(() => undefined);
    window.dispatchEvent(new MessageEvent("message", { data: { v: 1, type: "context-embed:ready" }, origin: "null", source: frames(block)[0].contentWindow }));
    expect(post.mock.calls[0]![0]).toMatchObject({ html: PAGE });
  });

  test("nothing runs once the mock has left the page", () => {
    const widget = new MockFrameWidget("mock", { kind: "inline", html: PAGE }, hostWith());
    const block = widget.toDOM();
    const button = run(block)!;
    widget.destroy(block);
    button.click();
    expect(frames(block).every((frame) => frame.getAttribute("sandbox") === "")).toBe(true);
  });
});

describe("in the editor", () => {
  function editor(doc: string): EditorView {
    const drawn = StateField.define({ create: (state) => decorationsFor(state), update: (_value, tr) => decorationsFor(tr.state), provide: (field) => EditorView.decorations.from(field) });
    const state = parsed(EditorState.create({ doc, selection: { anchor: doc.length }, extensions: [markdownLanguage(), mockHost.of(hostWith()), drawn] }));
    const view = new EditorView({ state, parent: document.body.appendChild(document.createElement("div")) });
    view.dispatch({});
    return view;
  }
  const NOTE = `# A\n\n\`\`\`html-preview\n${PAGE}\n\`\`\`\n\nafter`;
  const block = (view: EditorView) => view.dom.querySelector<HTMLElement>(".cm-lp-mock-block")!;

  test("typing elsewhere keeps a running mock running; changing the mock draws it still", () => {
    const view = editor(NOTE);
    run(block(view))!.click();
    view.dispatch({ changes: { from: view.state.doc.length, insert: " more" } });
    expectRunning(block(view));
    const at = view.state.doc.toString().indexOf("page</b>");
    view.dispatch({ changes: { from: at, to: at + 4, insert: "PAGE" } });
    expectStill(block(view), "<b>PAGE</b>");
    view.destroy();
  });

  test("a received note's mock has no Run", () => {
    const view = editor(`---\ntrust: "untrusted"\n---\n\n${NOTE}`);
    const [frame] = [...view.dom.querySelectorAll("iframe")];
    expect(frame.getAttribute("sandbox")).toBe("");
    expect(view.dom.querySelector(".cm-lp-mock-run")).toBeNull();
    view.destroy();
  });
});
