/**
 * @jest-environment jsdom
 */
/**
 * What the real session recorder keeps of the app's own markup, run with the options the app gives it. Attributes are
 * masked unless the replay needs them to draw the page. Every name, path and value is made up; nothing is sent.
 */
import { afterAll, afterEach, beforeAll, describe, expect, jest, test } from "@jest/globals";
import { createElement } from "react";
import type { ResolvedWebsitePage } from "@context/shared";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { createRoot } from "react-dom/client";
import { forceParsing } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { listHost, type ListNote } from "../features/console/files/listBlock/model";
import { livePreview, markdownLanguage } from "../features/console/files/livePreview";
import { DesignedSite } from "../features/site/website/DesignedSite.web";
import * as observability from "../features/observability/client";
import { maskReplayAttribute } from "../features/observability/replayAttributes";
import { postHogWebOptions } from "../features/observability/runtime.web";

type Node = { tagName?: string; attributes?: Record<string, unknown>; childNodes?: Node[] };
type Recorded = { type: number; data: { node?: Node; attributes?: { attributes: Record<string, unknown> }[]; adds?: { node: Node }[] } };
type Recorder = { record: (options: Record<string, unknown>) => (() => void) | undefined };

const MARKER = /fictional/i;
const cleanups: (() => void)[] = [];
let recorder: Recorder;

beforeAll(() => {
  Range.prototype.getClientRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  globalThis.DOMRect ??= class { x = 0; y = 0; width = 0; height = 0; top = 0; left = 0; right = 0; bottom = 0; } as never;
  require("posthog-js/dist/posthog-recorder");
  recorder = (window as unknown as { __PosthogExtensions__: { rrweb: Recorder } }).__PosthogExtensions__.rrweb;
});
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
  document.body.innerHTML = "";
  document.head.innerHTML = "";
});
afterAll(() => {
  jest.restoreAllMocks();
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 20));

/** Records the page as it is, then whatever `change` does to it. */
async function record(change: (stop: () => void) => void | Promise<void> = () => {}): Promise<Recorded[]> {
  const events: Recorded[] = [];
  const { sampleRate: _rate, maskCapturedNetworkRequestFn: _network, ...options } = postHogWebOptions({
    apiKey: "phc_fixture", host: "https://us.i.posthog.example", replaySampleRate: 1,
  }).session_recording;
  const stop = recorder.record({ ...options, emit: (event: Recorded) => void events.push(event) });
  await change(() => stop?.());
  await flush();
  stop?.();
  return events;
}

/** Every element the recording holds, from the first picture of the page and from later changes. */
function elements(events: Recorded[]): Node[] {
  const found: Node[] = [];
  const walk = (node: Node | undefined) => {
    if (node === undefined) return;
    if (node.attributes) found.push(node);
    node.childNodes?.forEach(walk);
  };
  for (const { data } of events) {
    walk(data.node);
    data.adds?.forEach((add) => walk(add.node));
    data.attributes?.forEach((changed) => found.push(changed));
  }
  return found;
}
const withClass = (events: Recorded[], name: string) =>
  elements(events).filter((node) => String(node.attributes?.class ?? "").split(" ").includes(name));

const NOTES: ListNote[] = [
  { path: "fictional-folder/fictional-one.md", updatedAt: 3, properties: { status: "Fictional column", owner: "Fictional person" } },
  { path: "fictional-folder/fictional-two.md", updatedAt: 2, properties: { status: "Fictional other" } },
];

async function editor(...lines: string[]): Promise<EditorView> {
  const parent = document.createElement("div");
  document.body.append(parent);
  const host = { load: async () => ({ notes: NOTES, complete: true }), open: () => undefined, selfPath: "fictional-folder/README.md" };
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: ["# Fictional note", "", ...lines, ""].join("\n"), selection: { anchor: 0 },
      extensions: [markdownLanguage(), livePreview(), listHost.of({ current: host })],
    }),
  });
  cleanups.push(() => view.destroy());
  // The first parse stops after 20 ms and goes on half a second later: on a busy runner nothing was drawn yet.
  forceParsing(view, view.state.doc.length, 5_000);
  await flush();
  return view;
}

const view: Extract<ResolvedWebsitePage, { kind: "page" }> = {
  kind: "page", siteName: "Fictional site", routePath: "/fictional-page", audience: "public", title: "Fictional page", description: null,
  markdown: "# Fictional page\n\n[More](/fictional-other-page)\n",
  navigation: [{ routePath: "/fictional-other-page", title: "Fictional other page" }],
};

function site(css = ".ctx-site .headline { color: red; }"): HTMLElement {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const design = {
    frame: '<nav>{ each item in site.nav }<a class="link" href="{ item.link }">{ item.title }</a>{ end }</nav><main>{ content }</main>',
    template: '<h1 class="headline">{ page.title }</h1>', css, fonts: [],
  };
  act(() => root.render(createElement(DesignedSite, { view, design, navigate: () => {}, hrefFor: (path: string) => `/@fictional-handle${path}` })));
  cleanups.push(() => act(() => root.unmount()));
  return container;
}

describe("the recorder keeps the page's shape and none of its words", () => {
  test("a list", async () => {
    const drawn = await editor("```list", "from: fictional-folder", "```");
    expect(drawn.dom.querySelector("[data-path]")?.getAttribute("data-path")).toMatch(MARKER);
    const events = await record();
    expect(withClass(events, "cm-lp-list-row")).toHaveLength(2);
    expect(JSON.stringify(events)).not.toMatch(MARKER);
  });

  test("a board", async () => {
    const drawn = await editor("```list", "from: fictional-folder", "group: status", "as: board", "```");
    expect(drawn.dom.querySelector<HTMLElement>(".cm-lp-board-col")?.dataset.value).toMatch(MARKER);
    const events = await record();
    expect(withClass(events, "cm-lp-board-col").length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(events)).not.toMatch(MARKER);
  });

  test("a table", async () => {
    const drawn = await editor("| Fictional heading | Other |", "| --- | --- |", "| 1 | 2 |");
    expect(drawn.dom.querySelector("[data-lp-label]")?.getAttribute("data-lp-label")).toMatch(MARKER);
    const events = await record();
    const cells = elements(events).filter((node) => node.attributes?.["data-lp-label"] !== undefined);
    expect(cells.length).toBeGreaterThan(0);
    // The styles find the first column and the header by these numbers.
    expect(cells.map((cell) => cell.attributes?.["data-lp-column"])).toContain("0");
    expect(JSON.stringify(events)).not.toMatch(MARKER);
  });

  test("a website page, with its meta tags", async () => {
    document.head.innerHTML = '<meta name="description" content="Fictional description"><meta property="og:title" content="Fictional page">';
    expect(site().querySelector("[data-ctx-path]")?.getAttribute("data-ctx-path")).toMatch(MARKER);
    const events = await record();
    expect(withClass(events, "headline")).toHaveLength(1);
    expect(withClass(events, "link")).toHaveLength(1);
    expect(JSON.stringify(events)).not.toMatch(MARKER);
  });

  test("a comment in the page, there from the start or added later", async () => {
    document.body.innerHTML = "<main><!-- Fictional comment --><p>x</p></main>";
    const events = await record(() => {
      document.querySelector("main")!.append(document.createComment("Fictional later comment"), document.createElement("aside"));
    });
    expect(elements(events).some((node) => node.tagName === "aside")).toBe(true);
    expect(JSON.stringify(events)).not.toMatch(MARKER);
  });

  test.each([["stopped", true], ["left running, which is what stopping prevents", false]])(
    "a website page's own stylesheet, with the recording %s", async (_name, stops) => {
      const stopForVisit = jest.spyOn(observability, "stopRecordingForVisit");
      cleanups.push(() => stopForVisit.mockRestore());
      const events = await record((stop) => {
        stopForVisit.mockImplementation(stops ? stop : () => {});
        site('.ctx-site .headline::after { content: "Fictional words"; background: url(data:image/png;base64,fictional); }');
      });
      expect(stopForVisit).toHaveBeenCalled();
      if (stops) expect(JSON.stringify(events)).not.toMatch(MARKER);
      else expect(JSON.stringify(events)).toMatch(MARKER);
    });

  test("and what changes after the first picture of the page", async () => {
    const box = document.createElement("div");
    document.body.append(box);
    const events = await record(() => {
      box.setAttribute("data-anything", "Fictional value");
      box.setAttribute("aria-expanded", "true");
      box.className = "opened";
      const row = document.createElement("a");
      row.setAttribute("data-path", "fictional-folder/fictional-new.md");
      row.className = "added";
      box.append(row);
    });
    expect(withClass(events, "opened")).toHaveLength(1);
    expect(withClass(events, "added")).toHaveLength(1);
    expect(elements(events).some((node) => node.attributes?.["aria-expanded"] === "true")).toBe(true);
    expect(JSON.stringify(events)).not.toMatch(MARKER);
  });
});

describe("what the replay needs to draw the page is kept", () => {
  test("layout, states, drawings and inlined styles come out as they went in", async () => {
    const sheet = document.createElement("style");
    document.head.append(sheet);
    sheet.sheet!.insertRule('[data-theme="dark"] .card { color: red; }');
    document.body.innerHTML = [
      '<div id="root"></div><p id="fictional-title"></p>',
      '<main data-theme="dark" dir="rtl" class="card wide" style="width: 40px; color: red">',
      '<table><tbody><tr><td colspan="2" data-lp-column="0" data-lp-row="3">x</td></tr></tbody></table>',
      '<button type="button" role="radio" aria-checked="true" aria-label="Fictional label" disabled>x</button>',
      '<svg viewBox="0 0 24 24" width="24" height="24"><path d="M0 0h24" fill="none" stroke="currentColor" stroke-width="2"></path></svg>',
      "</main>",
    ].join("");
    const events = await record();
    const of = (tag: string) => elements(events).find((node) => node.tagName === tag)?.attributes;
    // The app's height comes from the rule for `#root`; without it a replay of the app is an empty page.
    expect(of("div")).toEqual({ id: "root" });
    expect(of("p")).toEqual({ id: "[masked]" });
    expect(of("main")).toMatchObject({ "data-theme": "dark", dir: "rtl", class: "card wide", style: "width: 40px; color: red" });
    expect(of("td")).toMatchObject({ colspan: "2", "data-lp-column": "0", "data-lp-row": "3" });
    expect(of("button")).toMatchObject({ type: "button", role: "radio", "aria-checked": "true", "aria-label": "[masked]" });
    expect(of("svg")).toMatchObject({ viewBox: "0 0 24 24", width: "24", height: "24" });
    expect(of("path")).toEqual({ d: "M0 0h24", fill: "none", stroke: "currentColor", "stroke-width": "2" });
    expect(of("style")?._cssText).toContain('[data-theme="dark"] .card');
  });

  test("a state or number attribute holding anything else is masked, and so is a picture's address in a style", async () => {
    document.body.innerHTML = [
      '<p data-theme="Fictional theme" data-lp-row="Fictional row" aria-current="Fictional page" role="Fictional role"></p>',
      '<div style="color: red; background-image: url(https://files.example/fictional.png)"></div>',
    ].join("");
    const events = await record();
    const of = (tag: string) => elements(events).filter((node) => node.tagName === tag).map((node) => node.attributes);
    expect(of("p")).toEqual([{ "data-theme": "[masked]", "data-lp-row": "[masked]", "aria-current": "[masked]", role: "[masked]" }]);
    expect(of("div")).toEqual([{ style: "color: red; background-image: url()" }]);
  });

  // Every way a style can name a picture, on the first picture of the page and on a later change.
  test.each([
    ["an address with a bracket in it", 'url("https://files.example/a (1) fictional.png?key=fictional")', "url()"],
    ["the same in single quotes", "url('https://files.example/a (1) fictional.png')", "url()"],
    ["an address with an escaped quote", String.raw`url("https://files.example/a\") fictional.png")`, "url()"],
    ["an address with no closing quote", 'url("https://files.example/fictional.png', "url()"],
    ["a picture written into the style", 'url("data:image/png;base64,fictional")', "url()"],
    ["the same without quotes", "url(data:image/png;base64,fictional)", "url()"],
    ["a set of pictures", 'image-set("https://files.example/fictional (1).png" 1x, url("fictional-2.png") type("image/png") 2x)', "url()"],
    ["two addresses", 'url("fictional-1.png"), url(fictional-2.png)', "url(), url()"],
    // The recorder writes this one out as the page's whole address before the mask sees it.
    ["a drawing on the same page", 'url("#grain")', "url()"],
  ])("a style naming %s", async (_name, picture, kept) => {
    const first = document.createElement("section");
    const later = document.createElement("aside");
    document.body.append(first, later);
    const style = `color: red; background-image: ${picture}`;
    first.setAttribute("style", style);
    const events = await record(() => later.setAttribute("style", style));
    const styles = elements(events).map((node) => node.attributes?.style).filter((value) => value !== undefined);
    expect(styles).toEqual([`color: red; background-image: ${kept}`, `color: red; background-image: ${kept}`]);
    expect(JSON.stringify(events)).not.toMatch(MARKER);
  });

  test("a shape filled from a drawing on the same page keeps it, and one naming an address does not", async () => {
    document.body.innerHTML =
      '<svg><rect fill="url(#grain)"></rect><rect fill="url(https://files.example/fictional.svg#grain)"></rect></svg>';
    const events = await record();
    const fills = elements(events).filter((node) => node.tagName === "rect").map((node) => node.attributes?.fill);
    expect(fills).toEqual(["url(#grain)", "url()"]);
  });

  test("a drawing attribute with an escape in front of a bracket is masked whole", async () => {
    document.body.innerHTML = String.raw`<svg xmlns="http://www.w3.org/2000/svg"><rect fill="\75rl(fictional.svg)"></rect></svg>`;
    const events = await record();
    expect(elements(events).find((node) => node.tagName === "rect")?.attributes).toEqual({ fill: "[masked]" });
    expect(elements(events).find((node) => node.tagName === "svg")?.attributes).toEqual({ xmlns: "http://www.w3.org/2000/svg" });
  });

  test("a long run of escapes in a drawing attribute is read once, not once for each", () => {
    const started = performance.now();
    expect(maskReplayAttribute("fill", "\\".repeat(200_000))).toHaveLength(200_000);
    // Milliseconds when it is read once; about 15 seconds when each escape reads the rest again.
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  // A 10 MB mail attachment is about 13 million characters once it is written into a style.
  test("a very large picture written into a style is dropped, and the recording goes on", async () => {
    const box = document.createElement("section");
    document.body.append(box);
    const style = `color: red; background-image: url("data:image/png;base64,${"A".repeat(14_000_000)}")`;
    const events = await record(() => box.setAttribute("style", style));
    expect(elements(events).map((node) => node.attributes?.style).filter(Boolean)).toEqual(["color: red; background-image: url()"]);
  });

  test("a style that still holds something like an address is masked whole", async () => {
    document.body.innerHTML = [
      String.raw`<p style="background: \75rl(fictional.png)"></p>`,
      '<p style="--picture: \'https://files.example/fictional.png\'"></p>',
      '<p style="background: image-set(linear-gradient(rgb(0,0,0), red) 1x, \'fictional.png\' 2x)"></p>',
    ].join("");
    const events = await record();
    const styles = elements(events).filter((node) => node.tagName === "p").map((node) => node.attributes?.style);
    expect(styles).toEqual(["[masked]", "[masked]", "[masked]"]);
    expect(JSON.stringify(events)).not.toMatch(MARKER);
  });
});
