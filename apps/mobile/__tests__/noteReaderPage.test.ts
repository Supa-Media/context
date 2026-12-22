/**
 * @jest-environment jsdom
 */

/**
 * THE QUICK COPY STANDS WHERE THE APP WILL STAND.
 *
 * `public/note-reader-page.js` draws the app's bars and a note's text before the app has started, and it is a plain
 * file that can import nothing. So its numbers are held to the tokens here: change a bar's height, the reading
 * measure or a colour in the app and this fails, naming the number to change beside it. Without this the quick copy
 * drifts quietly and the page jumps again when the app takes over (Dev, 2026-12-22: "its a jarring transition").
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { layout, pointerType, radii, space, touchType } from "../features/design/tokens";
import { darkColors, lightColors } from "../features/design/tokens/colors";
import { darkShadows, lightShadows } from "../features/design/tokens/shadows";
import { liveEditorCss } from "../features/console/files/liveEditorWeb/stylesheet";
import { RAIL_PAGE_APPS, RAIL_PANEL_APPS } from "../features/console/aside/railApps";
import { kindOf } from "@context/shared/src/fileKinds.cjs";
import { densityFor } from "../features/app/density";

type Palette = Record<string, string>;
interface Read { path: string; text: string; readOnly: boolean }
const page = require("../public/note-reader-page.js") as {
  LIGHT: Palette; DARK: Palette; LIGHT_SHADOW: string; DARK_SHADOW: string;
  LAYOUT: Record<string, number>;
  css(): string;
  isCompact(page: unknown): boolean;
  drawFrame(el: HTMLElement, address: { slug: string; path: string; kind: string }, page: unknown, text: unknown): void;
  setRole(el: HTMLElement, role: string): void;
  drawNote(el: HTMLElement, read: Read, text: unknown): void;
};
const text = require("../public/note-reader-text.js") as unknown;

const PHONE = { innerWidth: 390, matchMedia: () => ({ matches: false }) };
const DESK = { innerWidth: 1440, matchMedia: () => ({ matches: true }) };

afterEach(() => {
  document.body.innerHTML = "";
});

function draw(read: Partial<Read>, { on = PHONE as unknown, role = "owner" } = {}) {
  const note: Read = { path: "projects/launch/brief.md", text: "# Brief\n\nWords", readOnly: false, ...read };
  const el = document.createElement("div");
  el.id = "note-reader";
  el.hidden = true;
  el.dataset.kind = kindOf(note.path);
  document.body.append(el);
  page.drawFrame(el, { slug: "alpha", path: note.path, kind: kindOf(note.path) }, on, text);
  const before = el.textContent;
  page.setRole(el, role);
  page.drawNote(el, note, text);
  return { el, before, at: (selector: string) => el.querySelector<HTMLElement>(selector) };
}

describe("its numbers are the app's", () => {
  test("the colours and shadows", () => {
    for (const name of Object.keys(page.LIGHT)) {
      expect([name, page.LIGHT[name]]).toEqual([name, (lightColors as unknown as Palette)[name]]);
      expect([name, page.DARK[name]]).toEqual([name, (darkColors as unknown as Palette)[name]]);
    }
    expect(page.LIGHT_SHADOW).toBe(lightShadows.floating);
    expect(page.DARK_SHADOW).toBe(darkShadows.floating);
  });

  test("the measures", () => {
    const { asideRail, topBarHeightCompact, editorPadPhone, ...tokens } = page.LAYOUT;
    for (const [name, value] of Object.entries(tokens)) expect([name, value]).toEqual([name, (layout as unknown as Record<string, number>)[name]]);
    expect(asideRail).toBe(48);
    expect(topBarHeightCompact).toBe(layout.chromeButton + space.x3);
    expect(liveEditorCss(lightColors)).toContain(`padding: 8px ${editorPadPhone}px 32px;`);
  });

  test("the type", () => {
    const css = page.css();
    expect(css).toContain(`#note-reader.nr-phone .nr-h1{font-size:${touchType.noteTitle}px}`);
    expect(css).toContain(`.nr-text{font:${layout.noteFontSize}px/24px`);
    expect(css).toContain(`.nr-title{font-size:${pointerType.title}px`);
    expect(css).toContain(`border-radius:${radii.control}px`);
    for (const ratio of ["2em", "1.4375em", "1.1875em", "1.05em"]) {
      expect(liveEditorCss(lightColors)).toContain(`font-size: ${ratio}`);
      expect(css).toContain(`font-size:${ratio}`);
    }
  });

  test("a table's rows, first column and gutter are the editor's own", () => {
    // Read off the running editor (2026-12-22): a row is 34 inside its hairlines, and the caption 6 and one line.
    const css = page.css();
    const editor = liveEditorCss(lightColors);
    expect(editor).toMatch(/\.cm-lp-grid-csv \.cm-lp-grid-table td \{\s*height: 34px;\s*padding: 0 8px;/);
    expect(css).toContain("td{box-sizing:content-box;height:34px;padding:0 8px;");
    expect(editor).toContain('td[data-lp-column="0"] { font-weight: 600; }');
    expect(css).toContain(".nr-gutter+td{font-weight:600}");
    expect(editor).toContain(".cm-lp-grid-live th, .cm-lp-grid-live td { min-width: 3ch; }");
    expect(css).toContain(".nr-gutter{min-width:3ch;");
    expect(editor).toContain(".cm-lp-grid-cap { height: auto; padding: 6px 2px 0; }");
  });

  test("the rail's icons, in number", () => {
    const { el } = draw({}, { on: DESK });
    const apps = RAIL_PANEL_APPS.filter((app) => ["meetings", "tex", "vault"].includes(app)).length + RAIL_PAGE_APPS.length;
    expect(el.querySelectorAll(".nr-rail span")).toHaveLength(apps + 1);
  });

  test("which layout is drawn, by the app's own rule", () => {
    for (const width of [390, 879, 880, 1180, 1440]) {
      for (const computer of [false, true]) {
        const here = page.isCompact({ innerWidth: width, matchMedia: () => ({ matches: computer }) });
        expect([width, computer, here]).toEqual([width, computer, densityFor(width, computer) === "compact"]);
      }
    }
    expect(page.isCompact({ innerWidth: 700, desktop: {} })).toBe(false);
  });
});

describe("the bars", () => {
  test("stand on a phone before the note is read, and ‹ works meanwhile", () => {
    const { el, before, at } = draw({});
    expect(el.hidden).toBe(false);
    expect(before).toContain("Notes");
    expect(before).not.toContain("Words");
    expect(at("a.nr-back")!.getAttribute("href")).toBe("/console/@alpha");
    expect(el.textContent).toContain("Words");
  });

  test("a computer gets the tab, the path, the tree's column and the rail", () => {
    const { at } = draw({ path: "1-projects/launch/2-brief.md" }, { on: DESK });
    expect(at(".nr-tab")!.textContent).toBe("brief");
    expect(at(".nr-crumbs")!.textContent).toBe("projects/launch/brief");
    expect(at(".nr-treehead")).not.toBeNull();
    expect(at(".nr-phonebar")).toBeNull();
  });

  test("the role decides the controls, and a note nobody writes is drawn as a reader's", () => {
    expect(draw({}).el.dataset.role).toBe("owner");
    expect(draw({}, { role: "editor" }).el.dataset.role).toBe("editor");
    expect(draw({}, { role: "something new" }).el.dataset.role).toBe("member");
    expect(draw({ readOnly: true }).el.dataset.role).toBe("member");
  });

  test("a control waits for a role that has it, and is never shown to somebody it is refused to", () => {
    for (const on of [PHONE, DESK]) {
      const { el } = draw({}, { on });
      const shown = (role: string | null) => {
        if (role === null) el.removeAttribute("data-role");
        else page.setRole(el, role);
        const seen = (selector: string) => [...el.querySelectorAll(selector)].map((each) => {
          for (let at: Element | null = each; at !== null && at !== el; at = at.parentElement) {
            if (getComputedStyle(at).visibility === "hidden") return false;
          }
          return true;
        });
        return { own: seen(".nr-own"), edit: seen(".nr-edit"), known: seen(".nr-known") };
      };
      const all = shown("owner");
      const counts = Object.fromEntries(Object.entries(all).map(([key, each]) => [key, each.length]));
      expect(counts).toEqual(on === PHONE ? { own: 1, edit: 3, known: 0 } : { own: 1, edit: 3, known: 1 });
      expect(Object.values(all).flat().every(Boolean)).toBe(true);
      expect(Object.values(shown(null)).flat().some(Boolean)).toBe(false);
      expect(shown("editor")).toEqual({ ...all, own: [false] });
      expect(shown("member")).toEqual({ ...all, own: [false], edit: [false, false, false] });
    }
  });

  test("a name in the address cannot add markup", () => {
    const { el } = draw({ path: 'projects/<img src=x onerror="alert(1)">/<b>x.md' }, { on: DESK });
    expect(el.querySelector("img, .nr-main b b")).toBeNull();
  });
});

describe("the note between them", () => {
  test("counts the properties as the app's row does", () => {
    const row = (front: string) => draw({ text: `---\n${front}\n---\n# A` }).at(".nr-props")?.textContent;
    expect(row("status: doing\nvisibility: team")).toBe("1 property");
    expect(row("status: doing\nowner: a")).toBe("2 properties");
    expect(draw({}).at(".nr-props")).toBeNull();
  });

  test("holds the chips' room exactly where the app will draw them", () => {
    const chips = (path: string, front: string, options = {}) => draw({ path, text: `${front}# A` }, options).at(".nr-chips")?.children.length;
    // In Projects somebody who can write is offered them; a loose note on a phone is not, and on a computer is.
    expect(chips("projects/a.md", "")).toBe(1);
    expect(chips("notes/a.md", "")).toBe(0);
    expect(chips("notes/a.md", "", { on: DESK })).toBe(1);
    expect(chips("projects/a.md", "", { role: "member" })).toBe(0);
    expect(chips("notes/a.md", "---\nstatus: doing\n---\n")).toBe(1);
    expect(chips("website/a.md", "")).toBeUndefined();
  });

  test("names a note whose text has no title, as the app does", () => {
    expect(draw({ text: "Only words" }).at(".nr-title")!.textContent).toBe("brief");
    expect(draw({ text: "---\ntitle: Stated\n---\n# Other" }).at(".nr-title")!.textContent).toBe("Stated");
    expect(draw({ text: "---\ntitle: Same\n---\n# Same" }).at(".nr-title")).toBeNull();
    expect(draw({}).at(".nr-title")).toBeNull();
  });

  test("a file the app draws as something else gets the bars alone", () => {
    for (const path of ["a/b.csv", "a/b.page.md", "a/b.excalidraw.md", "activity.md", "privacy.md"]) {
      expect(draw({ path, text: "secret,source" }).el.textContent).not.toContain("secret");
    }
  });

  test("a list item's indent is set on the line, not written as a style attribute in its markup", () => {
    const line = draw({ text: "- one" }).at("[data-columns]")!;
    expect(line.style.paddingLeft).toBe("2ch");
    expect(line.style.textIndent).toBe("-2ch");
  });
});
